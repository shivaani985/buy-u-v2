export const STUDENT_DOMAIN = "@iluv.ums.edu.my";
export const STAFF_DOMAIN = "@ums.edu.my";

export const STUDENT_FACULTIES = {
  FKI: "Fakulti Komputeran dan Informatik (FKI)",
  FKAL: "Fakulti Kewangan Antarabangsa Labuan (FKAL)",
} as const;
export const MATRIC_NUMBER_PATTERN = "[A-Z0-9\\-]{4,20}";
export const MATRIC_NUMBER_ERROR = "Enter a valid matric number (4–20 letters, numbers, or hyphens).";

function isStudentFaculty(value: string): value is keyof typeof STUDENT_FACULTIES {
  return Object.hasOwn(STUDENT_FACULTIES, value);
}

export function studentFacultyLabel(value: string) {
  return isStudentFaculty(value) ? STUDENT_FACULTIES[value] : value;
}

export function normalizeMatricNumber(raw: string) {
  const value = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  return new RegExp(`^${MATRIC_NUMBER_PATTERN}$`).test(value) ? value : null;
}

export function validateStudentRegistration(faculty: string, rawMatric: string) {
  if (!isStudentFaculty(faculty)) {
    return { valid: false, field: "faculty", error: "Select a faculty." } as const;
  }
  const matric = normalizeMatricNumber(rawMatric);
  if (!matric) {
    return { valid: false, field: "matricNumber", error: rawMatric.trim() ? MATRIC_NUMBER_ERROR : "Enter your matric number." } as const;
  }
  return { valid: true, faculty, matric } as const;
}

export type ExpectedUniversityRole = "student" | "staff";

export interface EmailValidationResult {
  valid: boolean;
  normalizedEmail: string;
  expectedRole?: ExpectedUniversityRole;
  error?: string;
}

/**
 * Enforces exact UMS university email domains:
 * - Student: user@iluv.ums.edu.my
 * - Staff:   user@ums.edu.my
 * Rejects lookalike or spoofed subdomains.
 */
// LOGIC: EMAIL VALIDATION — Enforces official UMSKAL student (@iluv.ums.edu.my) and staff (@ums.edu.my) domains
export function validateUniversityEmail(raw: string): EmailValidationResult {
  const normalized = raw.trim().toLowerCase();
  if (!normalized || !normalized.includes("@")) {
    return {
      valid: false,
      normalizedEmail: normalized,
      error: "Enter a valid UMS email address.",
    };
  }

  const parts = normalized.split("@");
  if (parts.length !== 2) {
    return {
      valid: false,
      normalizedEmail: normalized,
      error: "Enter a valid email address.",
    };
  }

  const [localPart, domainPart] = parts;
  if (!localPart || !/^[a-z0-9._+-]+$/i.test(localPart)) {
    return {
      valid: false,
      normalizedEmail: normalized,
      error: "Email address contains invalid characters.",
    };
  }

  if (domainPart === "iluv.ums.edu.my") {
    return {
      valid: true,
      normalizedEmail: normalized,
      expectedRole: "student",
    };
  }

  if (domainPart === "ums.edu.my") {
    return {
      valid: true,
      normalizedEmail: normalized,
      expectedRole: "staff",
    };
  }

  return {
    valid: false,
    normalizedEmail: normalized,
    error: `Use your official UMS email (${STUDENT_DOMAIN} for students or ${STAFF_DOMAIN} for staff).`,
  };
}

/**
 * Validates standard email syntax for password recovery only.
 * Does NOT bypass university domain checks on /login or /register.
 */
export function validateAnyEmailFormat(raw: string): {
  valid: boolean;
  normalizedEmail: string;
  error?: string;
} {
  const normalized = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    return {
      valid: false,
      normalizedEmail: normalized,
      error: "Enter a valid email address.",
    };
  }
  return { valid: true, normalizedEmail: normalized };
}

export function validatePassword(password: string): string | null {
  if (!password || password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  return null;
}

/**
 * Prevents open redirects by allowing only relative same-origin app paths.
 */
export function sanitizeNextPath(raw: string | null | undefined, fallback = "/marketplace"): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return fallback;
  }
  return trimmed;
}
