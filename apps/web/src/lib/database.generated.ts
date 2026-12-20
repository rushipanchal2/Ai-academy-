// Generated: supabase gen types typescript --local > apps/web/src/lib/database.generated.ts (do not edit)

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      marketing_briefs: {
        Row: {
          attempts: number;
          campaign_id: string | null;
          channels: string[];
          created_at: string;
          created_by: string | null;
          id: string;
          input: NonNullable<Json>;
          kind: string;
          last_error: string | null;
          source_ref: string | null;
          status: string;
          topic: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          campaign_id?: string | null;
          channels?: string[];
          created_at?: string;
          created_by?: string | null;
          id?: string;
          input?: NonNullable<Json>;
          kind: string;
          last_error?: string | null;
          source_ref?: string | null;
          status?: string;
          topic: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          campaign_id?: string | null;
          channels?: string[];
          created_at?: string;
          created_by?: string | null;
          id?: string;
          input?: NonNullable<Json>;
          kind?: string;
          last_error?: string | null;
          source_ref?: string | null;
          status?: string;
          topic?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      marketing_campaigns: {
        Row: {
          channels: string[];
          created_at: string;
          created_by: string | null;
          ends_on: string;
          goal: string;
          id: string;
          key_message: string | null;
          name: string;
          posts_per_week: number;
          starts_on: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          channels?: string[];
          created_at?: string;
          created_by?: string | null;
          ends_on: string;
          goal: string;
          id?: string;
          key_message?: string | null;
          name: string;
          posts_per_week?: number;
          starts_on: string;
          status?: string;
        };
        Update: {
          channels?: string[];
          created_at?: string;
          created_by?: string | null;
          ends_on?: string;
          goal?: string;
          id?: string;
          key_message?: string | null;
          name?: string;
          posts_per_week?: number;
          starts_on?: string;
          status?: string;
        };
        Relationships: [];
      };
      agent_runs: {
        Row: {
          error: string | null;
          finished_at: string | null;
          id: number;
          job_id: string | null;
          pipeline: string;
          started_at: string;
          stats: NonNullable<Json>;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          error?: string | null;
          finished_at?: string | null;
          id?: never;
          job_id?: string | null;
          pipeline: string;
          started_at?: string;
          stats?: NonNullable<Json>;
          status?: string;
        };
        Update: {
          error?: string | null;
          finished_at?: string | null;
          id?: never;
          job_id?: string | null;
          pipeline?: string;
          started_at?: string;
          stats?: NonNullable<Json>;
          status?: string;
        };
        Relationships: [];
      };
      agent_settings: {
        Row: {
          description: string | null;
          key: string;
          updated_at: string;
          updated_by: string | null;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          description?: string | null;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          value: NonNullable<Json>;
        };
        Update: {
          description?: string | null;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      agent_sources: {
        Row: {
          created_at: string;
          enabled: boolean;
          id: string;
          kind: string;
          last_error: string | null;
          last_fetched_at: string | null;
          last_status: number | null;
          max_items: number;
          name: string;
          source_type: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind: string;
          last_error?: string | null;
          last_fetched_at?: string | null;
          last_status?: number | null;
          max_items?: number;
          name: string;
          source_type?: string;
          url: string;
        };
        Update: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind?: string;
          last_error?: string | null;
          last_fetched_at?: string | null;
          last_status?: number | null;
          max_items?: number;
          name?: string;
          source_type?: string;
          url?: string;
        };
        Relationships: [];
      };
      ai_shorts: {
        Row: {
          headline: string;
          id: string;
          published_at: string;
          report: NonNullable<Json>;
          review_item_id: string;
          slug: string;
          source_title: string | null;
          source_url: string;
          summary: string;
          tags: string[];
          takeaway: string | null;
        };
        ComputedFields: never;
        Insert: {
          headline: string;
          id?: string;
          published_at?: string;
          report?: NonNullable<Json>;
          review_item_id: string;
          slug: string;
          source_title?: string | null;
          source_url: string;
          summary: string;
          tags?: string[];
          takeaway?: string | null;
        };
        Update: {
          headline?: string;
          id?: string;
          published_at?: string;
          report?: NonNullable<Json>;
          review_item_id?: string;
          slug?: string;
          source_title?: string | null;
          source_url?: string;
          summary?: string;
          tags?: string[];
          takeaway?: string | null;
        };
        Relationships: [];
      };
      content_plans: {
        Row: {
          attempts: number;
          created_at: string;
          created_by: string | null;
          id: string;
          input: NonNullable<Json>;
          kind: string;
          last_error: string | null;
          status: string;
          target_lesson_id: string | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          input: NonNullable<Json>;
          kind: string;
          last_error?: string | null;
          status?: string;
          target_lesson_id?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          input?: NonNullable<Json>;
          kind?: string;
          last_error?: string | null;
          status?: string;
          target_lesson_id?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      news_items: {
        Row: {
          abstract: string | null;
          created_at: string;
          id: string;
          note: string | null;
          published_at: string | null;
          score: number;
          source_id: string | null;
          source_type: string;
          status: string;
          title: string;
          title_key: string;
          url: string;
          url_hash: string;
        };
        ComputedFields: never;
        Insert: {
          abstract?: string | null;
          created_at?: string;
          id?: string;
          note?: string | null;
          published_at?: string | null;
          score?: number;
          source_id?: string | null;
          source_type?: string;
          status?: string;
          title: string;
          title_key: string;
          url: string;
          url_hash: string;
        };
        Update: {
          abstract?: string | null;
          created_at?: string;
          id?: string;
          note?: string | null;
          published_at?: string | null;
          score?: number;
          source_id?: string | null;
          source_type?: string;
          status?: string;
          title?: string;
          title_key?: string;
          url?: string;
          url_hash?: string;
        };
        Relationships: [];
      };
      review_items: {
        Row: {
          channel: string | null;
          checks: NonNullable<Json>;
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          id: string;
          idempotency_key: string;
          kind: string;
          model: string | null;
          origin: string;
          origin_id: string | null;
          payload: NonNullable<Json>;
          published_ref: string | null;
          scheduled_for: string | null;
          status: string;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          channel?: string | null;
          checks?: NonNullable<Json>;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          idempotency_key: string;
          kind: string;
          model?: string | null;
          origin: string;
          origin_id?: string | null;
          payload: NonNullable<Json>;
          published_ref?: string | null;
          scheduled_for?: string | null;
          status?: string;
          title: string;
        };
        Update: {
          channel?: string | null;
          checks?: NonNullable<Json>;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          idempotency_key?: string;
          kind?: string;
          model?: string | null;
          origin?: string;
          origin_id?: string | null;
          payload?: NonNullable<Json>;
          published_ref?: string | null;
          scheduled_for?: string | null;
          status?: string;
          title?: string;
        };
        Relationships: [];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          after: Json | null;
          before: Json | null;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: number;
          metadata: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: never;
          metadata?: NonNullable<Json>;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: never;
          metadata?: NonNullable<Json>;
        };
        Relationships: [];
      };
      course_modules: {
        Row: {
          course_id: string;
          id: string;
          position: number;
          summary: string | null;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          id?: string;
          position: number;
          summary?: string | null;
          title: string;
        };
        Update: {
          course_id?: string;
          id?: string;
          position?: number;
          summary?: string | null;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "course_modules_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "course_stats";
            referencedColumns: ["course_id"];
          },
          {
            foreignKeyName: "course_modules_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
        ];
      };
      courses: {
        Row: {
          accent: string;
          created_at: string;
          description: string | null;
          id: string;
          instructor_id: string | null;
          instructor_name: string | null;
          level: Database["public"]["Enums"]["course_level"];
          outcomes: string[];
          price_paise: number;
          published_at: string | null;
          slug: string;
          status: Database["public"]["Enums"]["content_status"];
          subtitle: string | null;
          tags: string[];
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          accent?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          instructor_id?: string | null;
          instructor_name?: string | null;
          level?: Database["public"]["Enums"]["course_level"];
          outcomes?: string[];
          price_paise?: number;
          published_at?: string | null;
          slug: string;
          status?: Database["public"]["Enums"]["content_status"];
          subtitle?: string | null;
          tags?: string[];
          title: string;
          updated_at?: string;
        };
        Update: {
          accent?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          instructor_id?: string | null;
          instructor_name?: string | null;
          level?: Database["public"]["Enums"]["course_level"];
          outcomes?: string[];
          price_paise?: number;
          published_at?: string | null;
          slug?: string;
          status?: Database["public"]["Enums"]["content_status"];
          subtitle?: string | null;
          tags?: string[];
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "courses_instructor_id_fkey";
            columns: ["instructor_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      enrollments: {
        Row: {
          completed_at: string | null;
          course_id: string;
          enrolled_at: string;
          source: Database["public"]["Enums"]["enrollment_source"];
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          course_id: string;
          enrolled_at?: string;
          source: Database["public"]["Enums"]["enrollment_source"];
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          course_id?: string;
          enrolled_at?: string;
          source?: Database["public"]["Enums"]["enrollment_source"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "enrollments_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "course_stats";
            referencedColumns: ["course_id"];
          },
          {
            foreignKeyName: "enrollments_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "enrollments_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      learning_path_courses: {
        Row: {
          course_id: string;
          path_id: string;
          position: number;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          path_id: string;
          position: number;
        };
        Update: {
          course_id?: string;
          path_id?: string;
          position?: number;
        };
        Relationships: [
          {
            foreignKeyName: "learning_path_courses_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "course_stats";
            referencedColumns: ["course_id"];
          },
          {
            foreignKeyName: "learning_path_courses_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "learning_path_courses_path_id_fkey";
            columns: ["path_id"];
            isOneToOne: false;
            referencedRelation: "learning_paths";
            referencedColumns: ["id"];
          },
        ];
      };
      learning_paths: {
        Row: {
          accent: string;
          created_at: string;
          description: string | null;
          id: string;
          level: Database["public"]["Enums"]["course_level"];
          outcomes: string[];
          position: number;
          slug: string;
          status: Database["public"]["Enums"]["content_status"];
          subtitle: string | null;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          accent?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          level?: Database["public"]["Enums"]["course_level"];
          outcomes?: string[];
          position?: number;
          slug: string;
          status?: Database["public"]["Enums"]["content_status"];
          subtitle?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          accent?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          level?: Database["public"]["Enums"]["course_level"];
          outcomes?: string[];
          position?: number;
          slug?: string;
          status?: Database["public"]["Enums"]["content_status"];
          subtitle?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      lesson_content: {
        Row: {
          body_md: string | null;
          cards: Json | null;
          lesson_id: string;
          resources: NonNullable<Json>;
          updated_at: string;
          video_provider: string | null;
          video_ref: string | null;
        };
        ComputedFields: never;
        Insert: {
          body_md?: string | null;
          cards?: Json | null;
          lesson_id: string;
          resources?: NonNullable<Json>;
          updated_at?: string;
          video_provider?: string | null;
          video_ref?: string | null;
        };
        Update: {
          body_md?: string | null;
          cards?: Json | null;
          lesson_id?: string;
          resources?: NonNullable<Json>;
          updated_at?: string;
          video_provider?: string | null;
          video_ref?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "lesson_content_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: true;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
        ];
      };
      lesson_progress: {
        Row: {
          completed_at: string | null;
          course_id: string;
          last_position_seconds: number | null;
          last_viewed_at: string;
          lesson_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          course_id: string;
          last_position_seconds?: number | null;
          last_viewed_at?: string;
          lesson_id: string;
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          course_id?: string;
          last_position_seconds?: number | null;
          last_viewed_at?: string;
          lesson_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lesson_progress_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "course_stats";
            referencedColumns: ["course_id"];
          },
          {
            foreignKeyName: "lesson_progress_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "lesson_progress_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: false;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "lesson_progress_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      lessons: {
        Row: {
          course_id: string;
          created_at: string;
          duration_minutes: number;
          id: string;
          is_preview: boolean;
          kind: Database["public"]["Enums"]["lesson_kind"];
          module_id: string;
          pass_pct: number;
          position: number;
          slug: string;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          course_id: string;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          is_preview?: boolean;
          kind: Database["public"]["Enums"]["lesson_kind"];
          module_id: string;
          pass_pct?: number;
          position: number;
          slug: string;
          title: string;
        };
        Update: {
          course_id?: string;
          created_at?: string;
          duration_minutes?: number;
          id?: string;
          is_preview?: boolean;
          kind?: Database["public"]["Enums"]["lesson_kind"];
          module_id?: string;
          pass_pct?: number;
          position?: number;
          slug?: string;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lessons_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "course_stats";
            referencedColumns: ["course_id"];
          },
          {
            foreignKeyName: "lessons_course_id_fkey";
            columns: ["course_id"];
            isOneToOne: false;
            referencedRelation: "courses";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "lessons_module_id_fkey";
            columns: ["module_id"];
            isOneToOne: false;
            referencedRelation: "course_modules";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          email: string;
          full_name: string | null;
          gstin: string | null;
          headline: string | null;
          id: string;
          is_suspended: boolean;
          phone_e164: string | null;
          state_code: string | null;
          suspended_at: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          email: string;
          full_name?: string | null;
          gstin?: string | null;
          headline?: string | null;
          id: string;
          is_suspended?: boolean;
          phone_e164?: string | null;
          state_code?: string | null;
          suspended_at?: string | null;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          email?: string;
          full_name?: string | null;
          gstin?: string | null;
          headline?: string | null;
          id?: string;
          is_suspended?: boolean;
          phone_e164?: string | null;
          state_code?: string | null;
          suspended_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      quiz_attempts: {
        Row: {
          answers: NonNullable<Json>;
          created_at: string;
          id: string;
          idempotency_key: string;
          lesson_id: string;
          max_score: number;
          passed: boolean;
          results: NonNullable<Json>;
          score: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answers: NonNullable<Json>;
          created_at?: string;
          id?: string;
          idempotency_key: string;
          lesson_id: string;
          max_score: number;
          passed: boolean;
          results: NonNullable<Json>;
          score: number;
          user_id: string;
        };
        Update: {
          answers?: NonNullable<Json>;
          created_at?: string;
          id?: string;
          idempotency_key?: string;
          lesson_id?: string;
          max_score?: number;
          passed?: boolean;
          results?: NonNullable<Json>;
          score?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quiz_attempts_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: false;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "quiz_attempts_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      quiz_questions: {
        Row: {
          correct_option_ids: string[];
          explanation: string | null;
          id: string;
          lesson_id: string;
          multi: boolean;
          options: NonNullable<Json>;
          position: number;
          prompt: string;
        };
        ComputedFields: never;
        Insert: {
          correct_option_ids: string[];
          explanation?: string | null;
          id?: string;
          lesson_id: string;
          multi?: boolean;
          options: NonNullable<Json>;
          position: number;
          prompt: string;
        };
        Update: {
          correct_option_ids?: string[];
          explanation?: string | null;
          id?: string;
          lesson_id?: string;
          multi?: boolean;
          options?: NonNullable<Json>;
          position?: number;
          prompt?: string;
        };
        Relationships: [
          {
            foreignKeyName: "quiz_questions_lesson_id_fkey";
            columns: ["lesson_id"];
            isOneToOne: false;
            referencedRelation: "lessons";
            referencedColumns: ["id"];
          },
        ];
      };
      user_roles: {
        Row: {
          granted_at: string;
          granted_by: string | null;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_at?: string;
          granted_by?: string | null;
          role: Database["public"]["Enums"]["app_role"];
          user_id: string;
        };
        Update: {
          granted_at?: string;
          granted_by?: string | null;
          role?: Database["public"]["Enums"]["app_role"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_roles_granted_by_fkey";
            columns: ["granted_by"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "user_roles_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      course_stats: {
        Row: {
          course_id: string;
          lesson_count: number;
          module_count: number;
          total_minutes: number;
        };
        ComputedFields: never;
        Relationships: [];
      };
    };
    Functions: {
      exam_attempt: {
        Args: { _attempt_id: string };
        Returns: Json;
      };
      exam_list_for_course: {
        Args: { _course_id: string };
        Returns: Json;
      };
      exam_log_event: {
        Args: { _attempt_id: string; _detail?: Json; _kind: string };
        Returns: undefined;
      };
      exam_overview: {
        Args: { _exam_id: string };
        Returns: Json;
      };
      exam_save_answer: {
        Args: { _attempt_id: string; _question_id: string; _response: Json };
        Returns: string;
      };
      exam_start: {
        Args: { _exam_id: string; _idempotency_key: string; _user_agent?: string };
        Returns: string;
      };
      exam_submit: {
        Args: { _attempt_id: string; _responses?: Json };
        Returns: Json;
      };
      certificate_claim: {
        Args: { _course_id: string };
        Returns: Json;
      };
      certificate_verify: {
        Args: { _code: string };
        Returns: Json;
      };
      leaderboard: {
        Args: { _period?: string; _course_id?: string | null; _limit?: number };
        Returns: Json;
      };
      my_progress: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      set_leaderboard_visible: {
        Args: { _visible: boolean };
        Returns: undefined;
      };
      staff_certificate_reissue: {
        Args: { _id: string };
        Returns: Json;
      };
      staff_certificate_set_revoked: {
        Args: { _id: string; _revoked: boolean; _reason?: string | null };
        Returns: undefined;
      };
      staff_certificates: {
        Args: { _query?: string | null; _limit?: number };
        Returns: Json;
      };
      referral_track_click: {
        Args: { _code: string; _path?: string | null; _visitor_hash?: string | null };
        Returns: Json;
      };
      referral_attribute: {
        Args: { _code: string; _click_id?: string | null; _source?: string };
        Returns: string;
      };
      referral_dashboard: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      referral_set_code: {
        Args: { _code: string };
        Returns: string;
      };
      referral_set_payout: {
        Args: {
          _method: string;
          _upi_vpa?: string | null;
          _bank_account_name?: string | null;
          _bank_ifsc?: string | null;
          _bank_account_number?: string | null;
          _pan?: string | null;
        };
        Returns: undefined;
      };
      referral_request_withdrawal: {
        Args: { _amount_paise: number; _idempotency_key: string };
        Returns: Json;
      };
      referral_cancel_withdrawal: {
        Args: { _id: string };
        Returns: undefined;
      };
      staff_referral_overview: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      staff_withdrawals: {
        Args: { _status?: string | null; _limit?: number };
        Returns: Json;
      };
      staff_withdrawal_decide: {
        Args: { _id: string; _approve: boolean; _note?: string | null };
        Returns: Json;
      };
      staff_withdrawal_mark_paid: {
        Args: { _id: string; _utr?: string | null; _razorpay_payout_id?: string | null };
        Returns: Json;
      };
      staff_withdrawal_mark_failed: {
        Args: { _id: string; _note: string };
        Returns: Json;
      };
      staff_referral_accounts: {
        Args: { _query?: string | null; _limit?: number };
        Returns: Json;
      };
      staff_referral_account_update: {
        Args: { _user_id: string; _status: string; _rate_bp?: number | null; _reason?: string | null };
        Returns: undefined;
      };
      staff_referral_settings_update: {
        Args: {
          _referral_rate_bp: number;
          _affiliate_rate_bp: number;
          _attribution_days: number;
          _hold_days: number;
          _min_withdrawal_paise: number;
          _tds_rate_bp: number;
          _tds_no_pan_rate_bp: number;
          _tds_threshold_paise: number;
        };
        Returns: undefined;
      };
      staff_commission_reverse: {
        Args: { _order_id: string; _reason: string };
        Returns: Json;
      };
      staff_referral_recompute: {
        Args: { _order_id: string };
        Returns: string;
      };
      staff_course_analytics: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      my_exams: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      staff_attempt_detail: {
        Args: { _attempt_id: string };
        Returns: Json;
      };
      staff_exam_attempts: {
        Args: { _exam_id: string };
        Returns: Json;
      };
      staff_exam_duplicate: {
        Args: { _exam_id: string };
        Returns: string;
      };
      staff_exam_get: {
        Args: { _exam_id: string };
        Returns: Json;
      };
      staff_exam_list: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      staff_exam_save: {
        Args: { _course_id: string; _data: Json; _exam_id: string | null };
        Returns: string;
      };
      staff_exam_set_questions: {
        Args: { _exam_id: string; _questions: Json };
        Returns: number;
      };
      staff_exam_set_status: {
        Args: { _exam_id: string; _status: Database["public"]["Enums"]["content_status"] };
        Returns: undefined;
      };
      staff_grade_answer: {
        Args: { _attempt_id: string; _feedback: string; _points: number; _question_id: string };
        Returns: Json;
      };
      staff_regrade_attempt: {
        Args: { _attempt_id: string };
        Returns: number;
      };
      marketing_mark_posted: {
        Args: { _id: string; _url?: string };
        Returns: string;
      };
      review_decide: {
        Args: { _approve: boolean; _id: string; _note?: string };
        Returns: string;
      };
      admin_set_role: {
        Args: { _grant: boolean; _role: Database["public"]["Enums"]["app_role"]; _target: string };
        Returns: undefined;
      };
      admin_set_suspended: {
        Args: { _reason?: string; _suspended: boolean; _target: string };
        Returns: undefined;
      };
      can_access_lesson: { Args: { _lesson_id: string; _uid?: string }; Returns: boolean };
      current_user_roles: {
        Args: Record<PropertyKey, never>;
        Returns: Database["public"]["Enums"]["app_role"][];
      };
      custom_access_token_hook: { Args: { event: Json }; Returns: Json };
      enroll_free: { Args: { _course_id: string }; Returns: boolean };
      enroll_path_free: { Args: { _path_id: string }; Returns: number };
      has_role: {
        Args: { _role: Database["public"]["Enums"]["app_role"]; _uid?: string };
        Returns: boolean;
      };
      is_enrolled: { Args: { _course_id: string; _uid?: string }; Returns: boolean };
      is_staff: { Args: { _uid?: string }; Returns: boolean };
      recompute_course_completion: {
        Args: { _course_id: string; _uid: string };
        Returns: undefined;
      };
      record_lesson_view: {
        Args: { _lesson_id: string; _position_seconds?: number };
        Returns: undefined;
      };
      set_lesson_complete: {
        Args: { _completed: boolean; _lesson_id: string };
        Returns: undefined;
      };
      staff_set_course_status: {
        Args: { _course_id: string; _status: Database["public"]["Enums"]["content_status"] };
        Returns: undefined;
      };
      submit_quiz: {
        Args: { _answers: Json; _idempotency_key: string; _lesson_id: string };
        Returns: Json;
      };
      write_audit: {
        Args: {
          _action: string;
          _after?: Json;
          _before?: Json;
          _entity_id: string;
          _entity_type: string;
          _metadata?: Json;
        };
        Returns: undefined;
      };
    };
    Enums: {
      app_role: "student" | "instructor" | "admin" | "affiliate";
      content_status: "draft" | "published" | "archived";
      course_level: "beginner" | "intermediate" | "advanced";
      enrollment_source: "free" | "purchase" | "admin" | "path";
      lesson_kind: "video" | "article" | "quiz" | "lab" | "cards";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      app_role: ["student", "instructor", "admin", "affiliate"],
      content_status: ["draft", "published", "archived"],
      course_level: ["beginner", "intermediate", "advanced"],
      enrollment_source: ["free", "purchase", "admin", "path"],
      lesson_kind: ["video", "article", "quiz", "lab", "cards"],
    },
  },
} as const;
