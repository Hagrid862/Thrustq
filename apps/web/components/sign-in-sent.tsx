'use client';

import { SIGN_IN_EXPIRES_IN_MINUTES } from '@thrustq/shared';
import { AuthHeading } from './auth-heading';
import { Button } from './button';

type Props = {
  /** The address the email went to, as the API stored it. The code entry of #174 sends it with the code. */
  email: string;
  /** Back to the email step, with the address filled in. */
  onChangeEmail: () => void;
};

/**
 * "Check your email" after a sign-in request (F1 step 2). The code field, wrong and expired code and "Resend link" are
 * #174's; this is the step they extend, on the same page, so the address never goes into the URL.
 */
export function SignInSent({ email, onChangeEmail }: Props) {
  return (
    <div className="flex flex-col gap-24">
      <AuthHeading
        focusOnMount
        body={
          <>
            We sent a sign-in link and code to <span className="break-all text-text-primary">{email}</span>. They work
            for {SIGN_IN_EXPIRES_IN_MINUTES} minutes.
          </>
        }
      >
        Check your email
      </AuthHeading>
      <Button variant="text" onClick={onChangeEmail} className="self-start max-lg:h-44">
        Use a different email
      </Button>
    </div>
  );
}
