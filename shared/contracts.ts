import { z } from 'zod';

// Input contracts (Zod). The database re-validates everything (constraints + RLS).

export const emailSchema = z.string().trim().min(1, 'יש להזין כתובת מייל').email('כתובת המייל לא תקינה');

export const passwordSchema = z
  .string()
  .min(8, 'הסיסמה צריכה לכלול לפחות 8 תווים')
  .max(72, 'הסיסמה ארוכה מדי');

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'יש להזין סיסמה'),
});

export const consentSchema = z.object({
  acceptTerms: z.literal(true, { error: 'כדי להמשיך יש לאשר את תנאי השימוש ומדיניות הפרטיות' }),
  adult: z.literal(true, { error: 'השירות מיועד לבני 18 ומעלה' }),
});

export const signUpSchema = z
  .object({ email: emailSchema, password: passwordSchema })
  .and(consentSchema);

export const resetRequestSchema = z.object({ email: emailSchema });

export const newPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: 'הסיסמאות אינן זהות', path: ['confirm'] });

export const LIFE_AREAS = [
  { id: 'study', label: 'לימודים' },
  { id: 'work', label: 'עבודה' },
  { id: 'home', label: 'בית' },
  { id: 'health', label: 'בריאות' },
  { id: 'leisure', label: 'פנאי' },
  { id: 'other', label: 'אחר' },
] as const;

export const CHALLENGES = [
  { id: 'overload', label: 'עומס' },
  { id: 'procrastination', label: 'דחיינות' },
  { id: 'time_management', label: 'ניהול זמן' },
  { id: 'other', label: 'אחר' },
] as const;

export type LifeAreaId = (typeof LIFE_AREAS)[number]['id'];
export type ChallengeId = (typeof CHALLENGES)[number]['id'];

const lifeAreaIds = LIFE_AREAS.map((a) => a.id) as [LifeAreaId, ...LifeAreaId[]];
const challengeIds = CHALLENGES.map((c) => c.id) as [ChallengeId, ...ChallengeId[]];

export const displayNameSchema = z
  .string()
  .trim()
  .max(60, 'השם ארוך מדי (עד 60 תווים)');

export const onboardingSchema = z.object({
  displayName: displayNameSchema,
  lifeAreas: z.array(z.enum(lifeAreaIds)).max(12),
  challenge: z.enum(challengeIds).nullable(),
});

export type SignInInput = z.infer<typeof signInSchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type OnboardingInput = z.infer<typeof onboardingSchema>;
