import { Suspense } from "react";
import { LoginForm } from "./LoginForm";

/**
 * The form is a client component (uncontrolled inputs, useSearchParams) and
 * needs the Suspense boundary that useSearchParams requires.
 */
export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
