import type { LeaderboardPeriod } from "@academy/shared/certificates";

export type ExamStanding = { id: string; title: string; pass_pct: number; best_pct: number | null; passed: boolean };
export type CourseProgress = {
  course_id: string; slug: string; title: string; accent: string;
  enrolled_at: string; completed_at: string | null; last_activity_at: string | null;
  lessons_done: number; lessons_total: number; exams: ExamStanding[]; eligible: boolean;
  certificate: { code: string; issued_at: string; revoked: boolean } | null;
};
export type MyProgress = {
  xp: { all: number; week: number; month: number };
  rank: number | null;
  leaderboard_visible: boolean;
  streak_days: number;
  activity: { day: string; xp: number }[];
  exams: { attempts: number; graded: number; passed: number; pending: number; avg_pct: number | null };
  courses: CourseProgress[];
};
export type LeaderboardRow = { rank: number; name: string; xp: number; is_me: boolean };
export type Leaderboard = {
  period: LeaderboardPeriod; course_id: string | null; rows: LeaderboardRow[];
  me: { xp: number; rank: number | null; visible: boolean; staff: boolean };
};
export type CourseAnalytics = {
  course_id: string; slug: string; title: string; status: string; enrolled: number; active_7d: number; completed: number;
  avg_progress_pct: number | null; exam_attempts: number; pass_rate_pct: number | null; avg_score_pct: number | null; certificates: number;
};
export type StaffCertificate = {
  id: string; code: string; recipient_name: string; course_title: string; course_slug: string; issued_at: string;
  score_pct: number | null; revoked: boolean; revoked_at: string | null; revoked_reason: string | null; email: string | null;
};
