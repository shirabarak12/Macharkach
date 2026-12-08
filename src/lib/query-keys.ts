// Every private query key starts with the user id, so one account never reads another's cache.
export const queryKeys = {
  profile: (userId: string) => ['user', userId, 'profile'] as const,
  inspiration: (userId: string) => ['user', userId, 'inspiration'] as const,
};
