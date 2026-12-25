"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { openAsCompanyAction, saveCompanyAccountAction, setCompanyAccountActiveAction } from "@/app/company-account-actions";
import { revokeCompanyLinkAction } from "@/app/company-actions";
import { PendingButton } from "@/components/PendingButton";

// No characters that are easy to mix up when read aloud or copied by hand (0/o, 1/l/i).
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
function newPassword() {
  let text = "";
  while (text.length < 12) {
    const [value] = crypto.getRandomValues(new Uint8Array(1));
    if (value < 248) text += LETTERS[value % LETTERS.length];
  }
  return text.replace(/(.{4})(?=.)/g, "$1-");
}

type Props = {
  company: { id: string; name: string };
  account: { username: string; active: boolean; lastLogin: string | null } | null;
  oldLink: { id: string; url: string | null } | null;
  loginUrl: string;
};

export function CompanyAccountControls({ company, account, oldLink, loginUrl }: Props) {
  const router = useRouter();
  const [username, setUsername] = useState(account?.username ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [handover, setHandover] = useState<string | null>(null);

  async function run(action: () => Promise<{ error?: string }>, success: string) {
    setBusy(true); setMessage(null);
    let ok = false;
    try {
      const result = await action();
      ok = !result.error;
      setMessage({ text: result.error ?? success, ok });
      if (ok) router.refresh();
    } catch { setMessage({ text: "Unable to save. Check your connection and try again.", ok: false }); }
    setBusy(false);
    return ok;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const name = username.trim().toLowerCase();
    const ok = await run(() => saveCompanyAccountAction(company.id, name, password), account ? "Login saved." : "Login created.");
    if (!ok) return;
    setUsername(name);
    setHandover(password ? `${loginUrl}\nUsername: ${name}\nPassword: ${password}` : null);
    setPassword("");
  }

  const form = (
    <form onSubmit={save} className="account-form">
      <label>Username<input value={username} onChange={event => setUsername(event.target.value)} required maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
      <label>{account ? "New password" : "Password"}
        <input value={password} onChange={event => setPassword(event.target.value)} required={!account} minLength={8} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false}
          placeholder={account ? "Leave empty to keep it" : "At least 8 characters"} />
      </label>
      <button className="btn secondary" type="button" disabled={busy} onClick={() => setPassword(newPassword())}>Generate password</button>
      <button className="btn" type="submit" disabled={busy}>{busy ? "Saving…" : account ? "Save" : "Create login"}</button>
    </form>
  );

  return (
    <div className="share-row">
      <div className="account-head">
        <strong>{company.name}</strong>
        {!account ? <span className="badge">No login yet</span>
          : account.active ? <span className="badge success">Login on</span> : <span className="badge danger">Blocked</span>}
        {account && <span className="small muted">{account.username} · {account.lastLogin ? `last signed in ${account.lastLogin}` : "never signed in"}</span>}
      </div>

      {handover && <div className="notice success account-handover">
        <div><strong>Send this to the company.</strong> The password is shown only now.</div>
        <pre>{handover}</pre>
        <button className="btn secondary" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(handover); setMessage({ text: "Copied.", ok: true }); }
          catch { setMessage({ text: "Select the text above and copy it.", ok: false }); }
        }}>Copy</button>
      </div>}

      {!account ? form : <>
        <div className="upload-controls">
          {account.active && <form action={openAsCompanyAction.bind(null, company.id)}><PendingButton className="btn secondary" pendingText="Opening…">Open as company</PendingButton></form>}
          <button className={account.active ? "btn danger" : "btn secondary"} type="button" disabled={busy} onClick={() => {
            if (account.active && !confirm("Block this company? It is signed out at once and its old link stops working too.")) return;
            void run(() => setCompanyAccountActiveAction(company.id, !account.active), account.active ? "Company blocked." : "Company can sign in again.");
          }}>{account.active ? "Block" : "Unblock"}</button>
        </div>
        <details><summary>Change username or password</summary>{form}</details>
      </>}

      {oldLink && <div className="small account-link">
        <span className="muted">Old link still works. {account ? "It turns off when the company signs in for the first time." : "Create a login to replace it."}</span>
        {oldLink.url && <a href={oldLink.url} target="_blank" rel="noopener noreferrer">Open link</a>}
        <button className="btn secondary sm" type="button" disabled={busy} onClick={() => {
          if (confirm("Turn off the old link now? Anyone using it loses access immediately.")) void run(() => revokeCompanyLinkAction(company.id, oldLink.id), "Old link turned off.");
        }}>Turn off now</button>
      </div>}
      {message && <div role="status" className="small" style={message.ok ? undefined : { color: "#b42318" }}>{message.text}</div>}
    </div>
  );
}
