// Hand-written to match supabase/migrations/*phase1*. Replace with
// `supabase gen types typescript --linked > src/lib/database.types.ts` once the project is linked.
import type { AppRole } from "@academy/shared/roles";
export type { AppRole };
type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type ProfileRow = {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  phone_e164: string | null;
  headline: string | null;
  bio: string | null;
  state_code: string | null;
  gstin: string | null;
  is_suspended: boolean;
  suspended_at: string | null;
  created_at: string;
  updated_at: string;
};
type UserRoleRow = { user_id: string; role: AppRole; granted_by: string | null; granted_at: string };
type AuditRow = {
  id: number;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: Json | null;
  after: Json | null;
  metadata: Json;
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: never;
        Update: Partial<Pick<ProfileRow, "full_name" | "avatar_url" | "phone_e164" | "headline" | "bio" | "state_code" | "gstin">>;
        Relationships: [];
      };
      user_roles: {
        Row: UserRoleRow;
        Insert: never;
        Update: never;
        Relationships: [
          { foreignKeyName: "user_roles_user_id_fkey"; columns: ["user_id"]; isOneToOne: false; referencedRelation: "profiles"; referencedColumns: ["id"] },
        ];
      };
      audit_log: { Row: AuditRow; Insert: never; Update: never; Relationships: [] };
    };
    Views: { [_ in never]: never };
    Functions: {
      has_role: { Args: { _role: AppRole; _uid?: string }; Returns: boolean };
      current_user_roles: { Args: Record<string, never>; Returns: AppRole[] };
      admin_set_role: { Args: { _target: string; _role: AppRole; _grant: boolean }; Returns: undefined };
      admin_set_suspended: { Args: { _target: string; _suspended: boolean; _reason?: string }; Returns: undefined };
    };
    Enums: { app_role: AppRole };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Profile = ProfileRow;
export type AuditEntry = AuditRow;
