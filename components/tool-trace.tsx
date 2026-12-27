'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Wrench,
} from 'lucide-react';

export interface ToolTraceProps {
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

export function ToolTrace({
  toolName,
  state,
  input,
  output,
  errorText,
}: ToolTraceProps) {
  const outputObj =
    typeof output === 'object' && output !== null
      ? (output as Record<string, unknown>)
      : null;
  const isToolError =
    state === 'output-error' ||
    Boolean(errorText) ||
    outputObj?.ok === false ||
    Boolean(outputObj?.error);
  const isRunning = state === 'input-streaming' || state === 'input-available';

  // Auto-expand blocked/failed tool calls so guardrails and errors stay clearly visible.
  const [open, setOpen] = useState(isToolError);

  const reason =
    errorText ??
    (typeof outputObj?.reason === 'string' ? outputObj.reason : undefined);
  const nextAction =
    typeof outputObj?.next_action === 'string'
      ? outputObj.next_action
      : undefined;

  return (
    <div
      className={`rounded-xl border text-xs ${
        isToolError
          ? 'border-red-200 bg-red-50/70'
          : 'border-neutral-200 bg-neutral-50'
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5 text-neutral-400" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-neutral-400" />
        )}
        <Wrench className="h-3.5 w-3.5 text-neutral-500" />
        <span className="font-mono font-medium text-neutral-800">
          {toolName}
        </span>
        <span className="ml-auto flex items-center gap-1">
          {isRunning ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-orange-500" />
          ) : isToolError ? (
            <AlertTriangle className="h-3.5 w-3.5 text-red-600" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          )}
          <span
            className={
              isToolError
                ? 'font-medium text-red-700'
                : isRunning
                  ? 'text-orange-600'
                  : 'text-emerald-700'
            }
          >
            {isRunning ? 'running' : isToolError ? 'blocked' : 'ok'}
          </span>
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-neutral-200/80 px-3 py-2.5">
          {reason && (
            <div className="rounded-lg bg-white p-2 text-red-700">
              <p className="font-medium">{reason}</p>
              {nextAction && (
                <p className="mt-1 text-neutral-600">{nextAction}</p>
              )}
            </div>
          )}
          {input !== undefined && (
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Args
              </div>
              <pre className="max-h-32 overflow-auto rounded-md bg-white p-2 font-mono text-[11px] text-neutral-700">
                {JSON.stringify(input, null, 2)}
              </pre>
            </div>
          )}
          {output !== undefined && (
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                Result
              </div>
              <pre className="max-h-48 overflow-auto rounded-md bg-white p-2 font-mono text-[11px] text-neutral-700">
                {JSON.stringify(output, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
