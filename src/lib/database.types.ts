// Database types for the M1 schema.
// Once a Supabase project exists, regenerate with:
//   npx supabase gen types typescript --project-id <ref> > src/lib/database.types.ts
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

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
      inspiration_messages: {
        Row: { id: string; text: string; sort_order: number; active: boolean; created_at: string };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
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
