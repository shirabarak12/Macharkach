// Every private query key starts with the user id, so one account never reads another's cache.
export const queryKeys = {
  profile: (userId: string) => ['user', userId, 'profile'] as const,
  inspiration: (userId: string) => ['user', userId, 'inspiration'] as const,
  categories: (userId: string) => ['user', userId, 'categories'] as const,
  tasks: (userId: string) => ['user', userId, 'tasks'] as const,
  taskList: (userId: string, filters: object) => ['user', userId, 'tasks', 'list', filters] as const,
  /** Under "tasks": a change of a task or an event refreshes both the lists and the calendar. */
  calendar: (userId: string, from: string, to: string) => ['user', userId, 'tasks', 'calendar', from, to] as const,
  event: (userId: string, id: string) => ['user', userId, 'tasks', 'event', id] as const,
  /** Under "tasks" too: a changed task may change what matters most and what a proposal can use. */
  top: (userId: string) => ['user', userId, 'tasks', 'top'] as const,
  plan: (userId: string, day: string) => ['user', userId, 'tasks', 'plan', day] as const,
  morning: (userId: string, day: string) => ['user', userId, 'tasks', 'morning', day] as const,
  /** Under "tasks": a changed hour or a deleted task changes the reminder and the numbers. */
  reminders: (userId: string) => ['user', userId, 'tasks', 'reminders'] as const,
  progress: (userId: string, period: string) => ['user', userId, 'tasks', 'progress', period] as const,
  mood: (userId: string) => ['user', userId, 'mood'] as const,
  groups: (userId: string) => ['user', userId, 'groups'] as const,
  groupList: (userId: string) => ['user', userId, 'groups', 'list'] as const,
  group: (userId: string, id: string) => ['user', userId, 'groups', 'one', id] as const,
  sharedMine: (userId: string) => ['user', userId, 'groups', 'mine'] as const,
  updates: (userId: string) => ['user', userId, 'groups', 'updates'] as const,
  google: (userId: string) => ['user', userId, 'google'] as const,
  notes: (userId: string) => ['user', userId, 'notes'] as const,
  dumps: (userId: string) => ['user', userId, 'dumps'] as const,
  aiStatus: (userId: string) => ['user', userId, 'ai-status'] as const,
  availability: (userId: string) => ['user', userId, 'availability'] as const,
  managedUsers: (userId: string) => ['user', userId, 'managed-users'] as const,
  subtasks: (userId: string, id: string) => ['user', userId, 'tasks', 'subtasks', id] as const,
  recurrence: (userId: string, id: string) => ['user', userId, 'tasks', 'recurrence', id] as const,
  task: (userId: string, id: string) => ['user', userId, 'tasks', 'one', id] as const,
};
