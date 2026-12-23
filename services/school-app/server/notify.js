/* In-app notifications. Only guardians the school has checked, and who have signed up, receive them. */
export async function notify(q, schoolId, studentIds, kind, title) {
  if (!studentIds.length) return;
  await q(`INSERT INTO notifications (school_id, guardian_id, student_id, kind, title)
    SELECT l.school_id, l.guardian_id, l.student_id, $3, $4 FROM student_guardians l
    JOIN parent_accounts p ON p.guardian_id = l.guardian_id AND p.password_hash <> ''
    WHERE l.school_id = $1 AND l.student_id = ANY($2::int[]) AND l.verified_at IS NOT NULL`, [schoolId, studentIds, kind, title.slice(0, 200)]);
}
