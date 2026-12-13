"use client";

import { useActionState, useState } from "react";
import { AlertCircle, CheckCircle2, Mail, User, UserPlus } from "lucide-react";
import { registerMember, type AuthActionState } from "@/app/auth/actions";
import { MATRIC_NUMBER_PATTERN, STUDENT_FACULTIES, validateUniversityEmail } from "@/lib/auth/validation";
import { PasswordInput } from "./PasswordInput";

const INITIAL_STATE: AuthActionState = { status: "idle" };
const inputClass = "h-11 w-full rounded-xl border border-[#D5D0E0] bg-[#FAF9FD] px-3.5 text-sm text-[#14121A] placeholder:text-[#8E889B] outline-none transition-all duration-150 focus:border-[#4E2A84] focus:bg-white focus:ring-2 focus:ring-[#4E2A84]/20 [&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#FAF9FD] focus:[&:-webkit-autofill]:shadow-[inset_0_0_0_1000px_#FFFFFF]";

export function RegisterForm() {
  const [email, setEmail] = useState("");
  const [faculty, setFaculty] = useState("");
  const [matric, setMatric] = useState("");
  const [state, formAction, pending] = useActionState(
    registerMember,
    INITIAL_STATE
  );
  const isStudent = validateUniversityEmail(email).expectedRole === "student";
  const facultyError = isStudent && state.field === "faculty" ? state.message : undefined;
  const matricError = isStudent && state.field === "matricNumber" ? state.message : undefined;

  return (
    <form action={formAction} className="space-y-3">
      {state.status === "error" && state.message && !state.field ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#F3B3B3] bg-[#FEF2F2] p-3 text-xs sm:text-sm text-[#991B1B]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />
          <span>{state.message}</span>
        </div>
      ) : null}

      {state.status === "success" && state.message ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-xs sm:text-sm text-[#065F46]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
          <span>{state.message}</span>
        </div>
      ) : null}

      <div>
        <label
          htmlFor="register-name"
          className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[#2E2A36]"
        >
          <User className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
          <span>Display Name</span>
        </label>
        <input
          id="register-name"
          name="displayName"
          type="text"
          autoComplete="name"
          required
          minLength={2}
          placeholder="How other UMSKAL members see you"
          className={inputClass}
        />
      </div>

      <div>
        <label
          htmlFor="register-email"
          className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-[#2E2A36]"
        >
          <Mail className="h-3.5 w-3.5 text-[#4E2A84]" aria-hidden="true" />
          <span>Official UMS Email</span>
        </label>
        <input
          id="register-email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          placeholder="name@iluv.ums.edu.my or name@ums.edu.my"
          className={inputClass}
        />
      </div>

      {isStudent ? (
        <>
          <div>
            <label htmlFor="register-faculty" className="mb-1 block text-[13px] font-semibold text-[#2E2A36]">Faculty</label>
            <select
              id="register-faculty" name="faculty" value={faculty}
              onChange={(event) => setFaculty(event.target.value)} required
              aria-invalid={Boolean(facultyError)} aria-describedby={facultyError ? "register-faculty-error" : undefined}
              className={inputClass}
            >
              <option value="" disabled>Select your faculty</option>
              {Object.entries(STUDENT_FACULTIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {facultyError ? <p id="register-faculty-error" role="alert" className="mt-1 text-xs text-[#991B1B]">{facultyError}</p> : null}
          </div>
          <div>
            <label htmlFor="register-matric" className="mb-1 block text-[13px] font-semibold text-[#2E2A36]">Matric Number</label>
            <input
              id="register-matric" name="matricNumber" type="text" value={matric}
              onChange={(event) => setMatric(event.target.value.toUpperCase())}
              required maxLength={20} pattern={MATRIC_NUMBER_PATTERN} title="4–20 letters, numbers, or hyphens"
              autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="e.g. BI23110001"
              aria-invalid={Boolean(matricError)} aria-describedby={matricError ? "register-matric-error" : "register-matric-help"}
              className={inputClass}
            />
            {matricError ? <p id="register-matric-error" role="alert" className="mt-1 text-xs text-[#991B1B]">{matricError}</p> : null}
            <p id="register-matric-help" className="mt-1 text-xs text-[#555062]">Shown with your display name on Free Items posts for signed-in members.</p>
          </div>
        </>
      ) : null}

      <PasswordInput
        id="register-password"
        name="password"
        label="Password"
        autoComplete="new-password"
        placeholder="At least 8 characters"
        minLength={8}
      />

      <PasswordInput
        id="register-confirm"
        name="confirmPassword"
        label="Confirm Password"
        autoComplete="new-password"
        placeholder="Re-enter password"
        minLength={8}
      />

      {/* UI: REGISTER BUTTON — Primary submit button for /register */}
      <button
        type="submit"
        disabled={pending}
        className="mt-1 inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#4E2A84] px-5 text-sm font-bold text-white shadow-md shadow-[#4E2A84]/15 transition-all duration-150 hover:bg-[#3D1E6B] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
      >
        <UserPlus className="h-4 w-4" aria-hidden="true" />
        <span>{pending ? "Creating account..." : "Create Buy-U Account"}</span>
      </button>
    </form>
  );
}
