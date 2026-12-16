/*
 * The one layout every email uses. Tables and inline styles, because mail apps ignore most stylesheets.
 * All text is escaped here; callers pass plain text.
 */
export type Layout = { subject: string; greeting: string; lines: string[]; link: string; action: string; reason: string; stop?: string | undefined };

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function renderText({ greeting, lines, link, action, stop }: Layout) {
  return [greeting, ...lines, `${action}: ${link}`, ...(stop ? [`Unsubscribe: ${stop}`] : [])].join("\n\n");
}

export function renderHtml({ subject, greeting, lines, link, action, reason, stop }: Layout) {
  const paragraph = (text: string) => `<p style="margin:0 0 16px;font-size:16px;line-height:26px;color:#3d4757;">${escape(text).replace(/\n/g, "<br>")}</p>`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:0;background-color:#eef1f6;font-family:${FONT};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escape(lines[0] ?? subject).slice(0, 140)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#eef1f6;">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e1e6ee;">
<tr><td style="background-color:#10141c;padding:24px 40px;">
<span style="font-size:20px;font-weight:700;letter-spacing:-0.3px;color:#ffffff;">Interview<span style="color:#9fd9e8;">Bit</span></span>
</td></tr>
<tr><td style="height:4px;background-color:#9fd9e8;font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td style="padding:40px 40px 16px;">
<h1 style="margin:0 0 24px;font-size:26px;line-height:34px;font-weight:700;letter-spacing:-0.4px;color:#10141c;">${escape(subject)}</h1>
${[greeting, ...lines].map(paragraph).join("\n")}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0 24px;"><tr>
<td style="border-radius:10px;background-color:#10141c;"><a href="${escape(link)}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${escape(action)} &rarr;</a></td>
</tr></table>
</td></tr>
<tr><td style="padding:24px 40px 32px;border-top:1px solid #e9edf3;">
<p style="margin:0;font-size:12px;line-height:20px;color:#8a94a6;">${escape(reason)}${stop ? ` <a href="${escape(stop)}" style="color:#5b6677;text-decoration:underline;">Unsubscribe</a>` : ""}</p>
</td></tr>
</table>
<p style="margin:20px 0 0;font-size:12px;color:#9aa3b2;">InterviewBit · Practice coding interviews</p>
</td></tr>
</table>
</body>
</html>`;
}
