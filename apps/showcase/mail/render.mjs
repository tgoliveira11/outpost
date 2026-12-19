// Project admission renders before sealing. Legacy relay renders after authenticated opening.
const origin = "https://outpost.tgoliveira11.tech";
const templates = new Map([
  ["verify", {
    subject: "Verify your email — Outpost", title: "Verify your email",
    body: "Confirm your email address to finish setting up your Outpost publisher account.",
    action: "Verify email", path: "/verify-email",
    note: "Use the latest link within 24 hours of your request. If you didn’t create an account, ignore this email."
  }],
  ["reset", {
    subject: "Reset your password — Outpost", title: "Reset your password",
    body: "Choose a new password for your Outpost publisher account. Your other sign-in methods will stay the same.",
    action: "Reset password", path: "/reset-password",
    note: "Use the latest link within one hour of your request. If you didn’t request a reset, ignore this email."
  }],
  ["sign-in", {
    subject: "New sign-in to Outpost", title: "New sign-in",
    body: "Someone signed in to your Outpost publisher account. If it was you, no action is needed.",
    note: "If you don’t recognize this sign-in, open Outpost directly, change your password and review your active sessions."
  }],
  ["password-changed", {
    subject: "Your Outpost password was changed", title: "Password changed",
    body: "The password for your Outpost publisher account has changed.",
    note: "If you didn’t make this change, open Outpost directly, reset your password and review your active sessions."
  }],
  ["two-factor-disabled", {
    subject: "Two-factor authentication disabled on Outpost", title: "Two-factor authentication turned off",
    body: "Your Outpost account no longer requires a second factor when you sign in.",
    note: "If you didn’t make this change, open Outpost directly, change your password and turn two-factor authentication back on."
  }],
  ["email-changed", {
    subject: "Your Outpost email address was changed", title: "Email address changed",
    body: "The email address for your Outpost publisher account has changed.",
    note: "If you didn’t make this change, contact the site administrator immediately through a trusted channel."
  }],
  ["rotation-check", {
    subject: "Outpost showcase email test", title: "Showcase delivery test",
    body: "This test email was requested by the showcase administrator to verify sender selection and delivery through Outpost Server.",
    note: "No action is required. This message contains no login links or credentials."
  }],
  ["validation", {
    subject: "Outpost Server delivery check", title: "Delivery check",
    body: "The Outpost showcase administrator requested this one-time email to check delivery through Outpost Server.",
    note: "If you received this message, the delivery check reached your mailbox. No sign-in or reply is needed."
  }]
]);

export function render(intent) {
  const {kind, token} = intent ?? {};
  const copy = templates.get(kind);
  if (!copy || Object.getPrototypeOf(intent) !== Object.prototype ||
      !Object.hasOwn(intent, "kind") || Reflect.ownKeys(intent).length !== (copy.path ? 2 : 1) ||
      (copy.path && (!Object.hasOwn(intent, "token") || typeof token !== "string" ||
        !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(token)))) {
    throw Error("Invalid showcase mail intent");
  }
  const {subject, title, body, note, action, path} = copy;
  const link = path ? origin + path + "?token=" + token : "";
  const label = (kind === "validation" || kind === "rotation-check") ? "Delivery" : "Publisher account";
  const text = ["Outpost", title, body, ...(link ? [action, link] : []), note, origin].join("\n\n");
  return {subject, html:layout({subject,title,body,label,note,link,action}), text};
}

function escape(value) {
  return value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replaceAll('"',"&quot;").replaceAll("'","&#39;");
}

// Only Server-verified MCP text enters this template. No caller-defined HTML.
export function renderMcpHtml(subject,text) {
  if (!subject?.trim() || !text?.trim()) throw Error("Missing MCP content");
  const title=escape(subject);
  return layout({subject:title,title,body:escape(text).replace(/\r\n?|\n/g,"<br>"),
    label:"MCP notification",note:"Sent through Outpost MCP to your verified account."});
}

function layout({subject,title,body,label,note,link="",action=""}) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#faf9f5;color:#202222;font:16px/1.55 Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#faf9f5"><tr><td align="center" style="padding:20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;text-align:left">
<tr><td style="padding:12px 0 20px;border-bottom:1px solid #d6d6cf;font:bold 27px Arial,sans-serif;letter-spacing:-1px;color:#202222"><span aria-hidden="true" style="color:#ee5019">◆</span> Outpost</td></tr>
<tr><td style="padding:36px 0;color:#202222">
<p style="margin:0;font:bold 12px Menlo,Consolas,monospace;text-transform:uppercase;letter-spacing:1px;color:#c73a08">${label}</p>
<h1 style="font:bold 32px/1.12 Arial,sans-serif;letter-spacing:-1px;margin:14px 0 20px">${title}</h1>
<p style="margin:0;font:17px/1.55 Arial,sans-serif">${body}</p>
${link ? `<p style="margin:24px 0"><a href="${link}" style="display:inline-block;padding:13px 20px;border-radius:6px;background:#c73a08;color:#ffffff;font:bold 16px/1.4 Arial,sans-serif;text-decoration:none">${action}</a></p>` : ""}
<p style="margin:20px 0 0;color:#565956;font:15px/1.55 Arial,sans-serif">${note}</p>
</td></tr>
<tr><td style="padding:20px 0;border-top:1px solid #d6d6cf;color:#565956;font:14px/1.5 Arial,sans-serif">Outpost · outpost.tgoliveira11.tech</td></tr>
</table></td></tr></table></body></html>`;
}
