import { google } from '@ai-sdk/google';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  stepCountIs,
  streamText,
  type UIMessage,
} from 'ai';
import {
  MAX_TOOL_STEPS,
  buildGenieSystemPrompt,
  getGenieModelName,
} from '@/lib/genie/config';
import {
  decideServerOrderAction,
  signPendingState,
  type PendingStage,
} from '@/lib/genie/confirmation';
import {
  buildModelToolsFromMcp,
  parseMcpToolResult,
  resolveMcpEndpointUrl,
  withUserMcpClient,
  type GeniePreviewEvent,
} from '@/lib/genie/mcp-client';
import { handleRouteError } from '@/lib/http';
import { extractTokenFromRequest, requireAuth } from '@/lib/services/auth';
import { getProfile } from '@/lib/services/profile';

export const maxDuration = 60;

export interface GenieMessageMetadata {
  pendingToken?: string;
  pendingPreview?: {
    confirmation_id: string;
    subtotal: number;
    requires_high_value_ack: boolean;
    reasons: string[];
    stage: PendingStage;
  };
  placedOrder?: {
    order_id: string;
    status: string;
    subtotal: number;
    eta_minutes: number;
    delivery_address: string;
  };
  errorKind?: 'rate_limit' | 'tool_error' | 'model_error';
  usage?: {
    inputTokens: number;
    outputTokens: number;
  };
}

type GenieUIMessage = UIMessage<GenieMessageMetadata>;

function getLatestUserText(messages: GenieUIMessage[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'user');
  if (!last) return '';
  return last.parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

function getPreviousAssistantPendingToken(
  messages: GenieUIMessage[]
): string | null {
  // Only inspect the message immediately preceding the latest user turn.
  if (messages.length < 2) return null;
  const prev = messages[messages.length - 2];
  if (prev.role !== 'assistant') return null;
  return prev.metadata?.pendingToken ?? null;
}

function streamTextReply(
  text: string,
  metadata?: GenieMessageMetadata
): Response {
  const id = `txt_${crypto.randomUUID()}`;
  const stream = createUIMessageStream<GenieUIMessage>({
    execute: ({ writer }) => {
      writer.write({ type: 'start', messageMetadata: metadata });
      writer.write({ type: 'text-start', id });
      writer.write({ type: 'text-delta', id, delta: text });
      writer.write({ type: 'text-end', id });
      writer.write({ type: 'finish', messageMetadata: metadata });
    },
  });
  return createUIMessageStreamResponse({ stream });
}

function formatVisibleError(err: unknown): { kind: GenieMessageMetadata['errorKind']; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusCode =
    typeof err === 'object' && err !== null && 'statusCode' in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : undefined;

  if (
    statusCode === 429 ||
    /429|rate\s*limit|resource_exhausted|quota/i.test(raw)
  ) {
    return {
      kind: 'rate_limit',
      message:
        'Gemini rate limit reached (429). Please wait a few seconds and try again.',
    };
  }
  return {
    kind: 'model_error',
    message: `Genie encountered an error: ${raw.slice(0, 240)}`,
  };
}

export async function POST(request: Request) {
  let userId: string;
  let bearerToken: string | null;
  try {
    const auth = await requireAuth(request);
    userId = auth.sub;
    bearerToken = extractTokenFromRequest(request);
    if (!bearerToken) {
      return new Response(
        JSON.stringify({ error: 'UNAUTHORIZED', message: 'Authentication required.' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }
  } catch (err) {
    return handleRouteError(err);
  }

  let body: { messages?: GenieUIMessage[] };
  try {
    body = (await request.json()) as { messages?: GenieUIMessage[] };
  } catch {
    return new Response(
      JSON.stringify({ error: 'INVALID_JSON', message: 'Body must be valid JSON.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) {
    return new Response(
      JSON.stringify({ error: 'EMPTY_MESSAGES', message: 'At least one message is required.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const mcpUrl = resolveMcpEndpointUrl(request);
  const latestUserText = getLatestUserText(messages);
  const previousPendingToken = getPreviousAssistantPendingToken(messages);

  // Server-enforced confirmation gate: only explicit "yes" in the turn AFTER a preview triggers place_order.
  const decision = decideServerOrderAction({
    latestUserText,
    userId,
    previousPendingToken,
  });

  if (decision.action === 'ask_second_confirm') {
    const signedToken = signPendingState(decision.pending);
    return streamTextReply(decision.message, {
      pendingToken: signedToken,
      pendingPreview: {
        confirmation_id: decision.pending.confirmation_id,
        subtotal: decision.pending.subtotal,
        requires_high_value_ack: true,
        reasons: decision.pending.reasons,
        stage: 'high_value_prompted',
      },
    });
  }

  if (decision.action === 'place' || decision.action === 'place_high_value') {
    try {
      const outcome = await withUserMcpClient(mcpUrl, bearerToken, async (client) => {
        const raw = await client.callTool({
          name: 'place_order',
          arguments: {
            confirmation_id: decision.confirmation_id,
            acknowledge_high_value: decision.acknowledge_high_value,
          },
        });
        return parseMcpToolResult(raw);
      });

      if (outcome.isError) {
        const reason = String(outcome.data.reason ?? 'Could not place order.');
        const nextAction = String(outcome.data.next_action ?? '');
        return streamTextReply(
          `Order was not placed: ${reason}${nextAction ? ` ${nextAction}` : ''}`,
          { errorKind: 'tool_error' }
        );
      }

      const d = outcome.data;
      const summary = [
        `Order confirmed!`,
        `Order ID: ${String(d.order_id)}`,
        `Status: ${String(d.status)}`,
        `Total: ₹${String(d.subtotal)}`,
        `ETA: ${String(d.eta_minutes)} min`,
        `Delivering to: ${String(d.delivery_address)}`,
      ].join('\n');

      return streamTextReply(summary, {
        placedOrder: {
          order_id: String(d.order_id),
          status: String(d.status),
          subtotal: Number(d.subtotal),
          eta_minutes: Number(d.eta_minutes),
          delivery_address: String(d.delivery_address),
        },
      });
    } catch (err) {
      const formatted = formatVisibleError(err);
      return streamTextReply(formatted.message, { errorKind: formatted.kind });
    }
  }

  // Normal agent turn: connect to our own /mcp endpoint using the user's Bearer token.
  const profile = await getProfile(userId);
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: { Authorization: `Bearer ${bearerToken}` },
    },
  });
  const mcpClient = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });

  try {
    await mcpClient.connect(transport);
  } catch (err) {
    const formatted = formatVisibleError(err);
    return new Response(
      JSON.stringify({ error: 'MCP_CONNECTION_ERROR', message: formatted.message }),
      { status: 502, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let lastPreview: GeniePreviewEvent | null = null;
  const tools = buildModelToolsFromMcp({
    client: mcpClient,
    onPreview: (preview) => {
      lastPreview = preview;
    },
  });

  const modelMessages = await convertToModelMessages(messages);
  const modelName = getGenieModelName();

  try {
    const result = streamText({
      model: google(modelName),
      system: buildGenieSystemPrompt(profile),
      messages: modelMessages,
      tools,
      stopWhen: stepCountIs(MAX_TOOL_STEPS),
      onFinish: async () => {
        await mcpClient.close().catch(() => {});
      },
      onError: async () => {
        await mcpClient.close().catch(() => {});
      },
    });

    return result.toUIMessageStreamResponse({
      messageMetadata: ({ part }): GenieMessageMetadata | undefined => {
        if (part.type === 'finish') {
          const totalUsage = (part as { totalUsage?: { inputTokens?: number; outputTokens?: number } }).totalUsage;
          const usage =
            totalUsage &&
            typeof totalUsage.inputTokens === 'number' &&
            typeof totalUsage.outputTokens === 'number'
              ? {
                  inputTokens: totalUsage.inputTokens,
                  outputTokens: totalUsage.outputTokens,
                }
              : undefined;
          if (lastPreview) {
            const pendingToken = signPendingState({
              user_id: userId,
              confirmation_id: lastPreview.confirmation_id,
              subtotal: lastPreview.subtotal,
              requires_high_value_ack: lastPreview.requires_high_value_ack,
              reasons: lastPreview.high_value_reasons,
              stage: 'preview',
            });
            return {
              pendingToken,
              pendingPreview: {
                confirmation_id: lastPreview.confirmation_id,
                subtotal: lastPreview.subtotal,
                requires_high_value_ack: lastPreview.requires_high_value_ack,
                reasons: lastPreview.high_value_reasons,
                stage: 'preview',
              },
              ...(usage ? { usage } : {}),
            };
          }
          if (usage) return { usage };
        }
        return undefined;
      },
      onError: (err) => formatVisibleError(err).message,
    });
  } catch (err) {
    await mcpClient.close().catch(() => {});
    const formatted = formatVisibleError(err);
    const status = formatted.kind === 'rate_limit' ? 429 : 500;
    return new Response(
      JSON.stringify({ error: formatted.kind ?? 'MODEL_ERROR', message: formatted.message }),
      { status, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
