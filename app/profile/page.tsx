import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ProfileForm } from '@/components/profile-form';
import { AUTH_COOKIE_NAME } from '@/lib/constants';
import { verifyAuthToken } from '@/lib/services/auth';
import { getProfile } from '@/lib/services/profile';

export default async function ProfilePage() {
  const token = (await cookies()).get(AUTH_COOKIE_NAME)?.value;
  if (!token) redirect('/login');

  let claims;
  try {
    claims = await verifyAuthToken(token);
  } catch {
    redirect('/login');
  }

  let profile;
  try {
    profile = await getProfile(claims.sub);
  } catch {
    redirect('/login');
  }

  return (
    <ProfileForm
      userEmail={claims.email}
      initial={{
        address: profile.address,
        city: profile.city,
        lat: profile.lat,
        lng: profile.lng,
        diet: profile.diet,
        allergens: profile.allergens,
        default_budget: profile.default_budget,
      }}
    />
  );
}
