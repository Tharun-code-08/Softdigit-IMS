import { useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { ErrorState } from '@/components/ErrorState';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrItem, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSettingSheet } from '@/components/hr/HrSettingSheet';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/hr/dates';
import {
  closedNote, mayChangeSetting, notValidText, SETTING_ABOUT, SETTING_CHANGES, SETTING_FORMS, sinceText, TAKE_BACK_SETTING, takeBackSettingRequest, takeBackSettingText,
} from '@/lib/hr/setting-forms';
import { SETTINGS, type HrSettingKey } from '@/lib/hr/settings-text';
import type { HrSetting, HrSettingLine } from '@/lib/hr/settings-types';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing } from '@/theme';

/** The window over the cards. It keeps the setting it was opened with. */
type Asking = { setting: HrSetting; /** The coming change to take back. Left out: another value. */ line?: HrSettingLine };

/**
 * Settings of HR, each with its value, since when, what is coming and what was before, and the window that changes it. `keys`:
 * those of this page. One that the company does not have is left out. `mayChange`: whoever may change these at all, such as
 * those of payroll; left out: whoever may change the staff. Used inside the scrolling of a page. The website's
 * settings/CompanyPage and SettingCard.
 */
export function HrSettingCards({ keys, mayChange }: { keys: readonly HrSettingKey[]; mayChange?: boolean }) {
  const settings = useHrSettings();
  const sender = useHrSender(SETTING_CHANGES);
  const { changePeople } = useHrRights();
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const readOnly = useReadOnlyPlan();
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setAsking(null);

  if (!settings.data) return settings.isError ? <ErrorState message={getApiErrorMessage(settings.error, 'Could not load the settings.')} onRetry={() => void settings.refetch()} /> : <ActivityIndicator color={colors.primary} />;
  const shown = settings.data.filter(({ key }) => keys.includes(key));
  return (
    <View style={styles.cards}>
      {readOnly && shown.length > 0 ? <HrLocked>Your workspace is read-only, so the settings cannot be changed.</HrLocked> : null}
      {shown.map((setting) => (
        <SettingCard key={setting.key} setting={setting} mayChange={!readOnly && mayChangeSetting(setting, { changePeople: mayChange ?? changePeople, isOwner })} busy={sender.isBusy(setting.key)} onAsk={(line) => setAsking({ setting, line })} />
      ))}
      {asking?.line ? <TakeBackSheet setting={asking.setting} line={asking.line} sender={sender} onClose={close} /> : null}
      {asking && !asking.line ? <HrSettingSheet setting={asking.setting} sender={sender} onClose={close} /> : null}
    </View>
  );
}

type CardProps = { setting: HrSetting; mayChange: boolean; busy: boolean; onAsk: (line?: HrSettingLine) => void };

function SettingCard({ setting: { key, now, coming, earlier, whoMayChange, problem }, mayChange, busy, onAsk }: CardProps) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  const { title } = SETTINGS[key];
  const words = SETTING_ABOUT[key];
  const button = words?.button ?? 'Change';
  return (
    <HrSection title={title}>
      {words ? <HrText tone="muted">{words.about}</HrText> : null}
      <HrText tone="strong">{now.text}</HrText>
      <HrText tone="muted">{sinceText(now)}</HrText>
      {now.reason ? <HrText>{`Reason: ${now.reason}`}</HrText> : null}
      {whoMayChange === 'NOBODY' ? <HrLocked>{closedNote(key)}</HrLocked> : null}
      {problem === 'CONTACT_NOT_VALID' ? <HrSheetText tone="warning">{notValidText(now.text)}</HrSheetText> : null}
      {mayChange && (SETTING_FORMS[key] || key === 'HR_CONTACT') ? <Button label={button} variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`${title}: ${button}`} onPress={() => onAsk()} /> : null}
      {coming.map((line) => (
        <HrItem key={line.id} first={false}>
          <HrText tone="strong">{`From ${formatDate(line.from ?? '')}: ${line.text}`}</HrText>
          <HrText tone="muted">{`Set by ${line.by}`}</HrText>
          <HrText>{`Reason: ${line.reason}`}</HrText>
          {mayChange ? <Button label="Take it back" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Take back the change from ${formatDate(line.from ?? '')}`} onPress={() => onAsk(line)} /> : null}
        </HrItem>
      ))}
      {earlier.length > 0 ? <Button label={showsEarlier ? 'Hide earlier values' : 'Show earlier values'} variant="ghost" size="sm" fullWidth={false} onPress={() => setShowsEarlier(!showsEarlier)} /> : null}
      {showsEarlier ? earlier.map((line) => (
        <HrItem key={line.id} first={false}>
          <HrText>{`From ${formatDate(line.from ?? '')}: ${line.text}`}</HrText>
          <HrText tone="muted">{`Set by ${line.by}. Reason: ${line.reason}`}</HrText>
        </HrItem>
      )) : null}
    </HrSection>
  );
}

function TakeBackSheet({ setting, line, sender, onClose }: { setting: HrSetting; line: HrSettingLine; sender: HrSender; onClose: () => void }) {
  return (
    <HrActionSheet
      {...TAKE_BACK_SETTING}
      about={SETTINGS[setting.key].title}
      follows={[takeBackSettingText(line)]}
      danger
      busy={sender.isBusy(setting.key)}
      save={async () => {
        const sent = await sender.send<unknown>([setting.key], takeBackSettingRequest(setting, line.id ?? ''));
        return sent && { problem: null };
      }}
      onClose={onClose}
    />
  );
}

const styles = StyleSheet.create({ cards: { gap: spacing.md } });
