import { Component, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { type Area, diagnostic } from './diagnostics';
import { BrandButton, useUI } from './ui';
import { strings } from './strings';

type Props = { area: Area; children: ReactNode; recover?: () => void };
type State = { failure: { error: unknown } | null };

export class Boundary extends Component<Props, State> {
  state: State = { failure: null };
  static getDerivedStateFromError(error: unknown) { return { failure: { error } }; }

  componentDidCatch(error: unknown) {
    console.warn('[Wmind]', diagnostic(this.props.area, error).trace);
  }

  render() {
    if (!this.state.failure) return this.props.children;
    return <Fallback area={this.props.area} recover={this.props.recover} error={this.state.failure.error}
      retry={() => this.setState({ failure: null })} />;
  }
}

function Fallback({ area, recover, error, retry }: Omit<Props, 'children'> & { error: unknown; retry: () => void }) {
  const { s, colors, lang } = useUI();
  const t = strings[lang];
  if (area === 'preview') {
    // A broken thumbnail must never block the surrounding template button or library.
    return <View style={{ width: 126, height: 76, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={s.small}>{t.previewUnavailable}</Text>
    </View>;
  }
  const info = diagnostic(area, error);
  const description = info.code === 'SQLITE_FULL' ? t.full : info.stage === 'db-open' ? t.dbOpen
    : info.stage === 'db-read' ? t.dbRead : area === 'editor' ? t.editorRetry : t.libraryRetry;
  return <SafeAreaView style={s.page}>
    <ScrollView contentContainerStyle={[s.section, { flexGrow: 1, justifyContent: 'center', width: '100%', maxWidth: 560, alignSelf: 'center' }]}>
      <Text accessibilityRole="header" style={s.h2}>{area === 'editor' ? t.editorUnavailable : t.libraryUnavailable}</Text>
      <Text style={s.body}>{description}</Text>
      <Text selectable style={s.small}>Wmind {nativeApplicationVersion} ({nativeBuildVersion}) · {info.trace}</Text>
      <BrandButton label={t.retry} action={retry} />
      {recover && <Pressable accessibilityRole="button" style={{ padding: 12, alignItems: 'center' }} onPress={recover}>
        <Text style={[s.body, { color: colors.accent }]}>{t.back}</Text>
      </Pressable>}
    </ScrollView>
  </SafeAreaView>;
}
