const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export type Rendered = { subject: string; text: string; html: string };

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function render(template: string, data: Record<string, unknown>, siteUrl: string): Rendered {
  const name = typeof data.fullName === "string" && data.fullName ? data.fullName.split(" ")[0] : "there";
  switch (template) {
    case "welcome":
      return {
        subject: "Welcome to AI Academy",
        text: `Hi ${name},\n\nYour account is ready. Start here: ${siteUrl}/dashboard\n`,
        html: `<p>Hi ${esc(name)},</p><p>Your account is ready. <a href="${esc(siteUrl)}/dashboard">Open your dashboard</a>.</p>`,
      };
    case "role_granted":
      return {
        subject: `You're now ${esc(data.role)} on AI Academy`,
        text: `Hi ${name},\n\nYou have been granted the ${String(data.role)} role.\n`,
        html: `<p>Hi ${esc(name)},</p><p>You have been granted the <b>${esc(data.role)}</b> role.</p>`,
      };
    case "purchase_receipt": {
      const total = inr.format(Number(data.totalPaise ?? 0) / 100);
      const course = String(data.courseTitle ?? "your course");
      const inv = data.invoiceNumber ? ` Invoice ${String(data.invoiceNumber)} is in your account.` : "";
      return {
        subject: `You're enrolled: ${course}`,
        text: `Hi ${name},\n\nPayment of ${total} received. You now have full access to ${course}.${inv}\n\nStart learning: ${siteUrl}/dashboard\nInvoices: ${siteUrl}/billing\n`,
        html: `<p>Hi ${esc(name)},</p><p>Payment of <b>${esc(total)}</b> received. You now have full access to <b>${esc(course)}</b>.${esc(inv)}</p>` +
          `<p><a href="${esc(siteUrl)}/dashboard">Start learning</a> · <a href="${esc(siteUrl)}/billing">Invoices</a></p>`,
      };
    }
    case "exam_result": {
      const exam = String(data.examTitle ?? "your exam");
      const score = `${Number(data.score ?? 0)}/${Number(data.maxScore ?? 0)}`;
      const verdict = data.passed ? "passed" : "did not pass";
      const url = `${siteUrl}/exams/${String(data.examId ?? "")}/attempt/${String(data.attemptId ?? "")}`;
      return {
        subject: `Result: ${exam}`,
        text: `Hi ${name},\n\nYour answers for ${exam} have been graded: ${score}, you ${verdict}.\n\nSee the feedback: ${url}\n`,
        html: `<p>Hi ${esc(name)},</p><p>Your answers for <b>${esc(exam)}</b> have been graded: <b>${esc(score)}</b>, you ${esc(verdict)}.</p>` +
          `<p><a href="${esc(url)}">See the feedback</a></p>`,
      };
    }
    case "certificate_issued": {
      const course = String(data.courseTitle ?? "your course");
      const url = `${siteUrl}/verify/${String(data.code ?? "")}`;
      return {
        subject: `Your certificate: ${course}`,
        text: `Hi ${name},\n\nCongratulations on completing ${course}. Your certificate ${String(data.code ?? "")} is ready.\n\nView, download or add it to LinkedIn: ${url}\n`,
        html: `<p>Hi ${esc(name)},</p><p>Congratulations on completing <b>${esc(course)}</b>. Your certificate <b>${esc(data.code)}</b> is ready.</p>` +
          `<p><a href="${esc(url)}">View, download or add it to LinkedIn</a></p>`,
      };
    }
    case "generic":
      return { subject: String(data.subject ?? "AI Academy"), text: String(data.text ?? ""), html: `<p>${esc(data.text)}</p>` };
    default:
      throw new PermanentError(`unknown template: ${template}`);
  }
}

/** Errors that retrying can't fix (bad template, invalid recipient): go straight to dead-letter. */
export class PermanentError extends Error {}
