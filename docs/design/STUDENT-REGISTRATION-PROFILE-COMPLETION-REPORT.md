# Buy-U Student Registration & Profile Integration

**Status:** Functionally accepted in the tested environment. Owner-reported manual acceptance passed 49/49. The rollback-only SQL verifier and the standalone migration both executed successfully in that environment, as reported by the owner.

## Implementation

- Student signups require an FKI or FKAL faculty selection and a free-text matric number that is normalized to uppercase. The landing authentication popup uses the same registration page. Staff and administrator registration retain their existing behavior.
- Faculty is saved to the existing student profile. The matric number is claimed when the student confirms their university email. The database enforces uniqueness across registration and one-time profile completion, including case and surrounding whitespace variations.
- University Identity displays the saved faculty and locked matric number. Existing profiles are preserved. Students with a missing matric number can still complete the field once.
- Free Items retains its existing signed-in display of contributor display name and matric number.

## Acceptance

| Test | Passed |
| --- | ---: |
| REG01 | 11/11 |
| REG02 | 9/9 |
| REG03 | 9/9 |
| REG04 | 10/10 |
| REG05 | 10/10 |
| **Total** | **49/49** |

Prior verification passed 13 focused regression tests, TypeScript, desktop and mobile registration checks, and isolated PostgreSQL verification with LF and CRLF inputs and rollback restoration.

[Migration](../sql/student-registration-profile.sql) · [Rollback-only verifier](../sql/student-registration-profile.verify.sql) · [Rollback SQL](../sql/student-registration-profile.rollback.sql) · [Release notes](../sql/student-registration-profile-release.md)

## Limits

- Email confirmation verifies access to the university mailbox. The matric number is self-declared, and its ownership is unverified.
- The first confirmed claim wins when signups declare the same matric number. The other student can still verify their email and use the existing one-time University Identity form.
- The pre-existing account-navigation ESLint finding remains outside this feature. Acceptance applies to the tested environment.
