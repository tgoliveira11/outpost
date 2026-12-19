import { test } from "node:test";
import assert from "node:assert/strict";
import { render } from "./render.mjs";

const token = Buffer.alloc(32, 255).toString("base64url");
for (const kind of ["verify", "reset", "sign-in", "password-changed", "two-factor-disabled", "email-changed", "rotation-check", "validation"]) {
  test(kind + " has matching fixed copy and only the intended links", () => {
    const path = kind === "verify" ? "/verify-email" : kind === "reset" ? "/reset-password" : "";
    const intent = path ? {kind, token} : {kind};
    const mail = render(intent);
    assert.deepEqual(mail, render({...intent}));
    assert.ok(!mail.subject.includes(token));
    assert.ok(mail.html.includes("<title>" + mail.subject + "</title>"));
    assert.doesNotMatch(mail.html, /<img|<script|<form|url\(/i);
    for (const line of mail.text.split("\n\n")) assert.ok(mail.html.includes(line.replace(/^https:\/\//,"")));
    const links = Array.from(mail.html.matchAll(/href="([^"]+)"/g), m => m[1]);
    assert.deepEqual(links, path ? ["https://outpost.tgoliveira11.tech" + path + "?token=" + token] : []);
    assert.throws(() => render({...intent, html:"unsafe"}), /Invalid showcase/);
    assert.throws(() => render(path ? {kind} : {kind,token}), /Invalid showcase/);
  });
}
test("refuse unknown templates, alternate URLs and malformed tokens", () => {
  for (const value of [null, {}, {kind:"constructor"}, {kind:"__proto__"},
    ...["", token + "&a=1", token + "\n", token.slice(0,42) + "B", "https://example.org", [token]]
      .map(token => ({kind:"verify",token}))]) assert.throws(() => render(value), /Invalid showcase/);
});
