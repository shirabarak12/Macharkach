// Database types for the M1 schema.
// Once a Supabase project exists, regenerate with:
//   npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type TaskTableRow = {
  id: string;
  owner_id: string;
  title: string;
  description: string | null;
  category_id: string | null;
  status: string;
  urgency: number | null;
  importance: number | null;
  due_date: string | null;
  due_at: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  duration_minutes: number | null;
  timezone: string | null;
  completed_at: string | null;
  deleted_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  version: number;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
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
        Insert: never;
        Update: { display_name?: string | null; onboarding_done?: boolean };
        Relationships: [];
      };
      preferences: {
        Row: {
          user_id: string;
          timezone: string;
          ai_enabled: boolean;
          proactive_enabled: boolean;
          challenge: string | null;
          life_areas: string[];
          notification_settings: Json;
          quiet_hours: Json | null;
          theme: string;
          created_at: string;
          updated_at: string;
          version: number;
        };
        Insert: never;
        Update: {
          timezone?: string;
          ai_enabled?: boolean;
          proactive_enabled?: boolean;
          challenge?: string | null;
          life_areas?: string[];
          notification_settings?: Json;
          quiet_hours?: Json | null;
          theme?: string;
        };
        Relationships: [];
      };
      categories: {
        Row: {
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
        Insert: { name: string; color?: string; icon?: string | null; sort_order?: number };
        Update: { name?: string; color?: string; icon?: string | null; sort_order?: number };
        Relationships: [];
      };
      tasks: {
        Row: TaskTableRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      inspiration_messages: {
        Row: { id: string; text: string; sort_order: number; active: boolean; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      task_save: {
        Args: { p_id: string | null; p_fields: Json; p_expected_version: number | null; p_operation_id: string };
        Returns: TaskTableRow;
      };
      task_complete: {
        Args: { p_id: string; p_completed: boolean; p_expected_version: number; p_operation_id: string };
        Returns: TaskTableRow;
      };
      task_delete: {
        Args: { p_id: string; p_expected_version: number; p_operation_id: string };
        Returns: TaskTableRow;
      };
      task_restore: {
        Args: { p_id: string; p_operation_id: string };
        Returns: TaskTableRow;
      };
      category_delete: { Args: { p_id: string }; Returns: number };
      search_tasks: {
        Args: {
          p_query?: string | null;
          p_category?: string | null;
          p_status?: string | null;
          p_date?: string | null;
          p_today?: string | null;
          p_deleted?: boolean;
          p_cursor_created?: string | null;
          p_cursor_id?: string | null;
          p_limit?: number;
        };
        Returns: TaskTableRow[];
        SetofOptions: { from: '*'; to: 'tasks'; isOneToOne: false; isSetofReturn: true };
      };
      accept_terms: {
        Args: { p_terms_version: string; p_privacy_version: string; p_adult: boolean };
        Returns: Database['public']['Tables']['profiles']['Row'];
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Profile = Database['public']['Tables']['profiles']['Row'];
export type Preferences = Database['public']['Tables']['preferences']['Row'];
export type InspirationMessage = Database['public']['Tables']['inspiration_messages']['Row'];
export type Category = Database['public']['Tables']['categories']['Row'];
export type Task = TaskTableRow;
