/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. Apache-2.0.
 *
 * Pre-auth screen, built from Cloudscape like the rest of the CMS: the same TopNavigation identity and
 * color-mode toggle as the app, then (on wide screens) a short "what this solution does" panel beside a
 * Cloudscape Container that holds the Amplify <Authenticator>. Every Authenticator route (sign in,
 * first-sign-in password change, TOTP setup / code, password reset) gets a Cloudscape Header with a
 * one-line explanation. The Authenticator's own controls are restyled to Cloudscape's tokens in
 * auth-styles.css, for light and dark mode. AuthGate renders this until Cognito reports `authenticated`,
 * then renders the app. Must be mounted under <Authenticator.Provider> and ColorModeProvider.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import { Box, Container, Header, SpaceBetween, TopNavigation } from '@cloudscape-design/components';
import { useColorMode } from '../context/ColorModeContext';
import { APP_NAME } from '../theme/tokens';

// Mirrors the Cognito password policy in source/cms/backend/lib/cms-stack.ts (minLength 12 + all classes).
const PASSWORD_RULES = 'At least 12 characters, with upper and lower case letters, a number and a symbol.';

const PIPELINE = [
  { stage: 'Upload', service: 'Amazon S3', detail: 'Source video lands in the source bucket' },
  { stage: 'Ingest', service: 'AWS Step Functions', detail: 'Validates and probes each asset' },
  { stage: 'Process', service: 'AWS Elemental MediaConvert', detail: 'Transcodes an adaptive CMAF ladder' },
  { stage: 'Publish', service: 'Amazon CloudFront', detail: 'Streams HLS and DASH worldwide' },
];

const header = (title: string, description?: ReactNode) =>
  function AuthHeader() {
    return (
      <div className="signin__header">
        <Header variant="h1" description={description}>
          {title}
        </Header>
      </div>
    );
  };

const withRules = (text: string) => (
  <SpaceBetween size="xs">
    <span>{text}</span>
    <span>{PASSWORD_RULES}</span>
  </SpaceBetween>
);

const components = {
  SignIn: { Header: header('Sign in', 'Manage uploads, workflows and playback for this deployment.') },
  ForceNewPassword: {
    Header: header('Choose a new password', withRules('Replace the temporary password from your invitation with one only you know.')),
  },
  SetupTotp: {
    Header: header('Set up multi-factor authentication', 'Scan the QR code with an authenticator app, then enter the 6-digit code it shows.'),
  },
  ConfirmSignIn: {
    Header: header('Enter your authentication code', `Open your authenticator app and enter the 6-digit code for ${APP_NAME}.`),
  },
  ForgotPassword: {
    Header: header('Reset your password', 'Enter your username or email. If it matches an account, we email you a verification code.'),
  },
  ConfirmResetPassword: {
    Header: header('Choose a new password', withRules('Enter the code from the email, then your new password.')),
  },
};

const newPassword = {
  password: { label: 'New password', placeholder: 'Enter a new password', autocomplete: 'new-password', isRequired: true },
  confirm_password: { label: 'Confirm new password', placeholder: 'Enter it again', autocomplete: 'new-password', isRequired: true },
};
const otp = (label: string) => ({ label, placeholder: '6-digit code', autocomplete: 'one-time-code', isRequired: true });
const usernameField = { label: 'Username or email', placeholder: 'Enter your username or email', autocomplete: 'username', isRequired: true };
const formFields = {
  signIn: {
    username: usernameField,
    password: { label: 'Password', placeholder: 'Enter your password', autocomplete: 'current-password', isRequired: true },
  },
  forceNewPassword: newPassword,
  setupTotp: { QR: { totpIssuer: APP_NAME }, confirmation_code: otp('Code from your authenticator app') },
  confirmSignIn: { confirmation_code: otp('Authentication code') },
  forgotPassword: { username: usernameField },
  confirmResetPassword: { confirmation_code: otp('Code from the email'), ...newPassword },
};

function SolutionOverview() {
  return (
    <section className="signin__story" aria-label={`About ${APP_NAME}`}>
      <SpaceBetween size="l">
        <SpaceBetween size="xs">
          <Box variant="h1" fontSize="display-l">
            Upload a video. Stream it everywhere.
          </Box>
          <Box variant="p" color="text-body-secondary">
            The workflow probes each upload, transcodes it to adaptive HLS and DASH, and delivers it through a global
            CDN. AWS Step Functions runs it end to end, with no servers to manage.
          </Box>
        </SpaceBetween>
        <ol className="signin__pipeline">
          {PIPELINE.map((s, i) => (
            <li key={s.stage} className="signin__step">
              <span className="signin__step-number" aria-hidden="true">
                {i + 1}
              </span>
              <div>
                <Box variant="h3" padding="n">
                  {s.stage}{' '}
                  <Box variant="span" color="text-body-secondary" fontSize="body-s" fontWeight="normal">
                    {s.service}
                  </Box>
                </Box>
                <Box variant="p" color="text-body-secondary" padding="n">
                  {s.detail}
                </Box>
              </div>
            </li>
          ))}
        </ol>
      </SpaceBetween>
    </section>
  );
}

function SignInPage() {
  const { route } = useAuthenticator((c) => [c.route]);
  const { dark, toggle } = useColorMode();
  const card = useRef<HTMLElement>(null);
  // Put the cursor in the first field of each step (username, new password, code, ...).
  useEffect(() => {
    card.current?.querySelector<HTMLInputElement>('input:not([type=hidden]):not([disabled])')?.focus();
  }, [route]);
  return (
    <div className="signin">
      {/* #top-nav: top-nav.css caps the logo height, as in the app shell. */}
      <div id="top-nav">
        <TopNavigation
          identity={{ href: '/', title: APP_NAME, logo: { src: '/AWS_logo_WHT_100.png', alt: 'AWS' } }}
          utilities={[
            {
              type: 'button',
              iconName: dark ? 'star-filled' : 'star',
              text: dark ? 'Dark' : 'Light',
              ariaLabel: 'Toggle color mode',
              onClick: () => toggle(),
            },
          ]}
        />
      </div>
      <div className="signin__body">
        <SolutionOverview />
        <main className="signin__card" ref={card}>
          <Container
            footer={
              route === 'signIn' ? (
                <Box textAlign="center" color="text-body-secondary" fontSize="body-s">
                  Access is by invitation. Contact your administrator for an account.
                </Box>
              ) : undefined
            }
          >
            <Authenticator loginMechanisms={['username', 'email']} hideSignUp components={components} formFields={formFields} />
          </Container>
        </main>
      </div>
    </div>
  );
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const { authStatus } = useAuthenticator((c) => [c.authStatus]);
  if (authStatus === 'authenticated') return <>{children}</>;
  if (authStatus === 'configuring') return null;
  return <SignInPage />;
}
