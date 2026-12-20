import { ogCard, OG_SIZE } from "@/lib/seo/og";

export const alt = "AI Academy: applied AI engineering courses";
export const size = OG_SIZE;
export const contentType = "image/png";

export default function Image() {
  return ogCard({ eyebrow: "Applied AI engineering", title: "Build with LLMs. Ship it. Prove it.", footer: "Courses · live classes · exams · verifiable certificates" });
}
