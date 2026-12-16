import { FormEvent, useMemo, useState } from "react";
import { api } from "../api";
import { Notice } from "./ui";
import { Check, Lock, Spinner } from "./icons";

const MIN_LENGTH = 8;

type Strength = { level: 0 | 1 | 2 | 3 | 4; label: string; percent: number; tip: string };

const LEVELS = ["Very weak", "Weak", "Fair", "Strong", "Very strong"] as const;

const COMMON = ["password", "wachtwoord", "welkom", "welcome", "admin", "qwerty", "azerty", "letmein", "12345", "abc123", "iloveyou"];

/** Rough strength estimate: character-pool entropy minus penalties for common patterns. */
export function passwordStrength(pw: string): Strength {
  if (!pw) return { level: 0, label: "", percent: 0, tip: `Use at least ${MIN_LENGTH} characters.` };

  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(Math.max(pool, 1));

  const lower = pw.toLowerCase();
  if (COMMON.some((w) => lower.includes(w))) bits *= 0.5;
  if (/(.)\1{2,}/.test(pw)) bits -= 10;
  if (/(?:0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|qwer|asdf)/i.test(pw)) bits -= 10;
  if (new Set(pw).size < pw.length / 2) bits -= 8;
  bits = Math.max(bits, 0);

  let level: Strength["level"] = bits < 28 ? 0 : bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  if (pw.length < MIN_LENGTH && level > 1) level = 1;

  let tip = "";
  if (pw.length < MIN_LENGTH) tip = `Use at least ${MIN_LENGTH} characters.`;
  else if (pool < 60) tip = "Mix upper and lower case, numbers and symbols.";
  else if (pw.length < 14) tip = "Longer is stronger: aim for 14+ characters.";
  else if (level < 3) tip = "Avoid common words, repeats and sequences.";

  return { level, label: LEVELS[level], percent: Math.max(8, Math.min(100, (bits / 90) * 100)), tip };
}

export function StrengthMeter({ password }: { password: string }) {
  const s = useMemo(() => passwordStrength(password), [password]);
  return (
    <div className={`strength lvl-${s.level}${password ? "" : " empty"}`}>
      <div
        className="strength-track"
        role="meter"
        aria-label="Password strength"
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={password ? s.level : 0}
        aria-valuetext={s.label || "No password"}
      >
        <div className="strength-fill" style={{ width: password ? `${s.percent}%` : "0%" }} />
      </div>
      <div className="strength-meta">
        <span className="strength-label">{s.label || "Strength"}</span>
        {s.tip && <span className="strength-tip">{s.tip}</span>}
      </div>
    </div>
  );
}

export function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== next;
  const canSubmit = current.length > 0 && next.length >= MIN_LENGTH && next === confirm && !pending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError("");
    setDone(false);
    setPending(true);
    api.changePassword(current, next)
      .then(() => {
        setCurrent("");
        setNext("");
        setConfirm("");
        setDone(true);
        window.setTimeout(() => setDone(false), 4000);
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setPending(false));
  };

  return (
    <form className="panel panel-pad" style={{ marginTop: 26 }} onSubmit={submit}>
      <h2 className="section-title">
        <span className="row" style={{ gap: 7 }}>
          <Lock size={15} className="ico" />
          Change password
        </span>
      </h2>
      <div className="form-grid pw-grid">
        <div className="field">
          <span className="label" id="lbl-pw-current">Current password</span>
          <input
            className="input"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
            aria-labelledby="lbl-pw-current"
            required
          />
        </div>
        <div className="field">
          <span className="label" id="lbl-pw-new">New password</span>
          <input
            className="input"
            type="password"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            autoComplete="new-password"
            aria-labelledby="lbl-pw-new"
            aria-describedby="pw-strength"
            required
          />
        </div>
        <div className="field">
          <span className="label" id="lbl-pw-confirm">Confirm new password</span>
          <input
            className={mismatch ? "input input-invalid" : "input"}
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
            aria-labelledby="lbl-pw-confirm"
            aria-invalid={mismatch}
            required
          />
          {mismatch ? (
            <span className="hint hint-err">Passwords do not match</span>
          ) : confirm && confirm === next ? (
            <span className="hint hint-ok"><Check size={12} /> Passwords match</span>
          ) : null}
        </div>
      </div>

      <div id="pw-strength" style={{ marginTop: 14 }}>
        <StrengthMeter password={next} />
      </div>

      <div className="row" style={{ justifyContent: "space-between", marginTop: 14, gap: 12 }}>
        <span className="hint">Your other sessions will be signed out.</span>
        <button className="btn btn-primary" disabled={!canSubmit}>
          {pending && <Spinner />}
          Update password
        </button>
      </div>
      {error && <Notice kind="err">{error}</Notice>}
      {done && <Notice kind="ok">Password updated.</Notice>}
    </form>
  );
}
