// Every private query key starts with the user id, so one account never reads another's cache.
export const queryKeys = {
  profile: (userId: string) => ['user', userId, 'profile'] as const,
  inspiration: (userId: string) => ['user', userId, 'inspiration'] as const,
  categories: (userId: string) => ['user', userId, 'categories'] as const,
  tasks: (userId: string) => ['user', userId, 'tasks'] as const,
  taskList: (userId: string, filters: object) => ['user', userId, 'tasks', 'list', filters] as const,
  task: (userId: string, id: string) => ['user', userId, 'tasks', 'one', id] as const,
  taskMeta: (userId: string, ids: string[]) => ['user', userId, 'tasks', 'meta', ids] as const,
  subtasks: (userId: string, parentId: string) => ['user', userId, 'tasks', 'subtasks', parentId] as const,
  rule: (userId: string, ruleId: string) => ['user', userId, 'tasks', 'rule', ruleId] as const,
};
