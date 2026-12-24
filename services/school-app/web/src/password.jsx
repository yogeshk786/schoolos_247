/* Changing your own password. Also the screen shown after the owner gives someone a temporary one. */
import { api, Form, Field } from "./lib.jsx";

export function PasswordForm({ given, onDone }) {
  return (
    <Form button="Save new password" onSubmit={async (f) => {
      if (f.password !== f.again) throw new Error("The two new passwords are not the same.");
      await api("/me/password", { method: "POST", body: { current: f.current, password: f.password } });
      await onDone?.();
      return "Password changed. Use it the next time you sign in.";
    }}>
      <Field label={given ? "Password you were given" : "Your password now"} name="current" type="password" autoComplete="current-password" required />
      <Field label="New password (8 or more characters)" name="password" type="password" minLength="8" autoComplete="new-password" required />
      <Field label="New password again" name="again" type="password" minLength="8" autoComplete="new-password" required />
    </Form>
  );
}
