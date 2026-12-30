import {
  AlertDialog,
  AlertDialogContent,
  List,
  ListItem,
  ListSection,
  Segment,
  SegmentedControl,
  Text,
} from '@lurtia/lurt-native';
import Constants from 'expo-constants';
import { LogOut } from 'lucide-react-native';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSession } from '../src/auth/session-context';
import { type Appearance, useAppearance } from '../src/ui/appearance';
import { PersonAvatar } from '../src/ui/person-avatar';
import { Screen } from '../src/ui/screen';

export default function Settings() {
  const { session, signOut } = useSession();
  const { appearance, setAppearance } = useAppearance();
  const [asking, setAsking] = useState(false);
  if (!session) return null;
  return (
    <Screen back title="Settings">
      <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, gap: 20 }}>
        <List>
          <ListSection title="Account">
            <ListItem
              title={session.user.name ?? session.user.email}
              description={session.user.name ? session.user.email : undefined}
              leading={<PersonAvatar person={{ id: session.user.id, name: session.user.name ?? session.user.email }} />}
            />
            <ListItem title="Workspace" value={session.workspace.name} />
            <ListItem title="Instance" description={session.baseUrl} />
            <ListItem title="Access" value={session.scope === 'read_write' ? 'Read and write' : 'Read only'} />
          </ListSection>
        </List>

        <View className="gap-2">
          <Text size="sm" weight="semibold" tone="muted" role="heading">
            Appearance
          </Text>
          <SegmentedControl
            fullWidth
            aria-label="Appearance"
            value={appearance}
            onValueChange={(next) => setAppearance(next as Appearance)}
          >
            <Segment value="system">System</Segment>
            <Segment value="light">Light</Segment>
            <Segment value="dark">Dark</Segment>
          </SegmentedControl>
        </View>

        <List>
          <ListSection footer={`Thrustq ${Constants.expoConfig?.version ?? ''}`}>
            <ListItem title="Sign out" destructive onPress={() => setAsking(true)} testID="sign-out" />
          </ListSection>
        </List>
      </ScrollView>

      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent
          tone="danger"
          icon={<LogOut />}
          title="Sign out?"
          description={
            session.ownsToken
              ? 'The token of this device is revoked.'
              : 'The token is removed from this device. Revoke it in the web app if you no longer need it.'
          }
          confirmLabel="Sign out"
          onConfirm={signOut}
        />
      </AlertDialog>
    </Screen>
  );
}
