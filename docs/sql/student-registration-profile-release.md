# Student registration release

1. On a staging clone of the current schema, run `student-registration-profile.verify.sql`. It embeds the migration and rolls back its changes.
2. Keep Supabase email confirmation enabled. In staging, apply the standalone migration and deploy the app together. Test registration through the actual Auth API, the email link, and University Identity after signing out and back in. Confirm that a second claimant gets the existing one-time entry form if their number was claimed first.
3. After owner approval, pause new signups during the hosted release window. Apply `student-registration-profile.sql` once, deploy the matching app, and reopen signups after checking the release. The old app omits the now-required fields. The new app relies on the new trigger to save faculty and defer the matric claim.
4. To roll back the release, pause new signups, revert the app, and run `student-registration-profile.rollback.sql`. It restores the previous signup handler and removes the new confirmation trigger and index. It retains every saved profile value. For a pending signup that confirms after rollback, use the existing one-time University Identity form to complete a missing matric number. Reopen signups once the previous app and schema are both restored.

The migration stops if any existing unconfirmed student already holds a matric number or if existing values conflict after normalization. Review any such records before proceeding. A matric number is self-entered. Email confirmation establishes mailbox access, and the first confirmed claim wins.
