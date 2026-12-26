// Every private query key starts with the user id, so one account never reads another's cache.
export const queryKeys = {
  profile: (userId: string) => ['user', userId, 'profile'] as const,
  inspiration: (userId: string) => ['user', userId, 'inspiration'] as const,
  categories: (userId: string) => ['user', userId, 'categories'] as const,
  tasks: (userId: string) => ['user', userId, 'tasks'] as const,
  taskList: (userId: string, filters: object) => ['user', userId, 'tasks', 'list', filters] as const,
  managedUsers: (userId: string) => ['user', userId, 'managed-users'] as const,
  subtasks: (userId: string, id: string) => ['user', userId, 'tasks', 'subtasks', id] as const,
  recurrence: (userId: string, id: string) => ['user', userId, 'tasks', 'recurrence', id] as const,
  task: (userId: string, id: string) => ['user', userId, 'tasks', 'one', id] as const,
};
