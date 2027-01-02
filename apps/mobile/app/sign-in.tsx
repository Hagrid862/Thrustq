import {
  Alert,
  Button,
  Heading,
  KeyboardAwareScrollView,
  List,
  ListItem,
  ListSection,
  OtpInput,
  PasswordInput,
  Segment,
  SegmentedControl,
  Text,
  TextField,
} from '@lurtia/lurt-native';
import type { CurrentUser, CurrentUserWorkspace } from '@thrustq/shared';
import { type ComponentRef, useEffect, useRef, useState } from 'react';
import { Image, Platform, View } from 'react-native';
import Animated, { FadeInRight, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSession } from '../src/auth/session-context';
import { loadLastUrl, type Session } from '../src/auth/session-storage';
import { confirmCode, endBrowserSession, finishSignIn, requestCode, signInWithToken } from '../src/auth/sign-in';
import { parseInstanceUrl } from '../src/lib/instance-url';
import { errorText } from '../src/ui/states';

type Step =
  | { name: 'start' }
  | { name: 'code'; baseUrl: string; email: string }
  | { name: 'workspace'; baseUrl: string; me: CurrentUser };

const tokenName = () => {
  const device = Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : 'Android';
  return `Thrustq app (${device})`;
};

const CODE_PROBLEMS = {
  wrong_code: 'That code does not match.',
  expired: 'This code has expired. Ask for a new one.',
  invite_only: 'Thrustq is invite-only for now.',
  no_workspace: 'You have no workspace yet. Create one in the web app, then sign in here.',
} as const;

export default function SignIn() {
  const { signIn } = useSession();
  const [step, setStep] = useState<Step>({ name: 'start' });
  const [method, setMethod] = useState('email');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [token, setToken] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const codeInput = useRef<ComponentRef<typeof OtpInput>>(null);

  // Android closes the keyboard as the email field leaves, also one `autoFocus` has just opened for the code. So
  // there the code takes the focus once that field is gone.
  useEffect(() => {
    if (step.name !== 'code' || Platform.OS !== 'android') return;
    const timer = setTimeout(() => codeInput.current?.focus(), 300);
    return () => clearTimeout(timer);
  }, [step.name]);

  useEffect(() => {
    loadLastUrl()
      .then((url) => url && setAddress((current) => current || url))
      .catch(() => undefined);
  }, []);

  /** One thing at a time, with its failure shown in the form. */
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const instance = (): string | null => {
    const parsed = parseInstanceUrl(address);
    if (!parsed.ok) {
      setError(parsed.error);
      return null;
    }
    return parsed.url;
  };

  const sendCode = () =>
    run(async () => {
      const baseUrl = instance();
      if (!baseUrl) return;
      if (!email.includes('@')) return setError('Enter your email address.');
      const status = await requestCode(baseUrl, email.trim().toLowerCase());
      if (status === 'invite_only') return setError(CODE_PROBLEMS.invite_only);
      setCode('');
      setStep({ name: 'code', baseUrl, email: email.trim().toLowerCase() });
    });

  const submitToken = () =>
    run(async () => {
      const baseUrl = instance();
      if (!baseUrl) return;
      if (!token.trim()) return setError('Paste an API token.');
      const session = await signInWithToken(baseUrl, token);
      // iOS offers to save a secret field that still has text as it leaves the screen, `oneTimeCode` or not.
      setToken('');
      await signIn(session);
    });

  const choose = async (baseUrl: string, me: CurrentUser, workspace: CurrentUserWorkspace) => {
    const session: Session = await finishSignIn(baseUrl, me, workspace, tokenName());
    await signIn(session);
  };

  const confirm = (value: string) =>
    run(async () => {
      if (step.name !== 'code') return;
      const result = await confirmCode(step.baseUrl, step.email, value);
      if (result.status !== 'signed_in') {
        setCode('');
        return setError(CODE_PROBLEMS[result.status]);
      }
      const [only, ...more] = result.me.workspaces;
      if (only && !more.length) return choose(step.baseUrl, result.me, only);
      setStep({ name: 'workspace', baseUrl: step.baseUrl, me: result.me });
    });

  const back = () => {
    if (step.name === 'workspace') void endBrowserSession(step.baseUrl);
    setError(null);
    setStep({ name: 'start' });
  };

  return (
    <KeyboardAwareScrollView
      className="flex-1 bg-bg" // On a tablet the form keeps the width of a phone instead of stretching across the screen.
      contentContainerClassName="w-full max-w-md grow justify-center gap-5 self-center p-6"
    >
      <View className="items-center gap-3">
        <Image source={require('../assets/splash-icon.png')} className="size-16" aria-hidden />
        <Heading level="h2">Sign in to Thrustq</Heading>
      </View>

      {error ? <Alert appear tone="danger" title={error} /> : null}

      <Animated.View
        key={step.name}
        entering={FadeInRight.duration(240)}
        exiting={FadeOut.duration(80)}
        className="gap-4"
      >
        {step.name === 'start' ? (
          <>
            <SegmentedControl fullWidth aria-label="Sign in with" value={method} onValueChange={setMethod}>
              <Segment value="email">Email</Segment>
              <Segment value="token">API token</Segment>
            </SegmentedControl>
            <TextField
              label="Instance address"
              placeholder="tasks.example.com"
              value={address}
              onValueChange={setAddress}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              textContentType="URL"
              testID="instance-address"
            />
            {method === 'email' ? (
              <Animated.View key="email" entering={FadeInRight.duration(180)} className="gap-4">
                <TextField
                  label="Email"
                  value={email}
                  onValueChange={setEmail}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  returnKeyType="send"
                  onSubmitEditing={sendCode}
                  testID="email"
                />
                <Button loading={busy} onPress={sendCode} testID="send-code">
                  Send sign-in code
                </Button>
              </Animated.View>
            ) : (
              <Animated.View key="token" entering={FadeInRight.duration(180)} className="gap-4">
                <PasswordInput
                  label="API token"
                  helper="Make one in the web app: Settings, API tokens."
                  value={token}
                  onValueChange={setToken}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  // Keeps iOS from offering to save the token in Passwords, where it does not belong.
                  textContentType="oneTimeCode"
                  onSubmitEditing={submitToken}
                  testID="api-token"
                />
                <Button loading={busy} onPress={submitToken} testID="use-token">
                  Sign in
                </Button>
              </Animated.View>
            )}
          </>
        ) : step.name === 'code' ? (
          <>
            <Text size="md" tone="muted" className="text-center">
              Enter the 6-digit code sent to {step.email}.
            </Text>
            <OtpInput
              className="items-center"
              aria-label="Sign-in code"
              length={6}
              value={code}
              onValueChange={setCode}
              onValueComplete={confirm}
              loading={busy}
              autoFocus={Platform.OS !== 'android'}
              ref={codeInput}
              testID="code"
            />
            <Button variant="ghost" onPress={back}>
              Use another address
            </Button>
          </>
        ) : (
          <>
            <List>
              <ListSection title="Choose a workspace">
                {step.me.workspaces.map((workspace) => (
                  <ListItem
                    key={workspace.id}
                    title={workspace.name}
                    description={workspace.role}
                    disabled={busy}
                    onPress={() => run(() => choose(step.baseUrl, step.me, workspace))}
                  />
                ))}
              </ListSection>
            </List>
            <Button variant="ghost" onPress={back}>
              Cancel
            </Button>
          </>
        )}
      </Animated.View>
      <Animated.View layout={LinearTransition.duration(180)} />
    </KeyboardAwareScrollView>
  );
}
