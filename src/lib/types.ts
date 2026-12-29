import type { AddressForm, Theme } from '@shared/contracts';

// Rows as the local server returns them (db/migrations). Dates are ISO text.
export type Profile = {
  id: string;
  display_name: string | null;
  onboarding_done: boolean;
  adult_confirmed_at: string | null;
  terms_version: string | null;
  terms_accepted_at: string | null;
  privacy_version: string | null;
  privacy_accepted_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type Preferences = {
  user_id: string;
  timezone: string;
  ai_enabled: boolean;
  proactive_enabled: boolean;
  reminders_enabled: boolean;
  challenge: string | null;
  life_areas: string[];
  theme: Theme;
  address_form: AddressForm | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type InspirationMessage = { id: string; text: string; sort_order: number };

export type Category = {
  id: string;
  user_id: string;
  name: string;
  color: string;
  icon: string | null;
  is_default_general: boolean;
  sort_order: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type Task = {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  status: string;
  urgency: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_date: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string | null;
  completed_at: string | null;
  deleted_at: string | null;
  created_by: string | null;
  parent_id: string | null;
  recurrence_id: string | null;
  /** Set when this is my own copy of a task from a group. The name and the last date belong to the group. */
  shared_task_id: string | null;
  /** The day of this occurrence in its series; it stays when only this occurrence moves. */
  occurrence_key: string | null;
  /** Only when the task comes from a search or from GET /tasks/:id. */
  subtasks_total?: number;
  subtasks_done?: number;
  recurring?: boolean;
  postponed_count?: number;
  shared_group?: { id: string; name: string } | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type SessionUser = { id: string; email: string; role: 'user' | 'admin' };

export type ManagedUser = {
  id: string;
  email: string;
  display_name: string | null;
  role: 'user' | 'admin';
  blocked: boolean;
  created_at: string;
};
