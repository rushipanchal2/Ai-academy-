export type LoadedCourse = { course: unknown; lessons: Record<string, unknown>; exams?: Record<string, unknown> };
export function stableUuid(key: string): string;
export function loadCourse(dir: string): LoadedCourse;
export function buildCourseSql(input: LoadedCourse): string;
export function courseDirs(): string[];
export function seedPathFor(dir: string): string;
