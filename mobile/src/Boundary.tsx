import { Component, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application';
import { type Area, diagnostic } from './diagnostics';
import { s, teal } from './ui';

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
    const { area, recover } = this.props;
    if (area === 'preview') {
      // An optional thumbnail must never make the local library inaccessible.
      // The enclosing card still lets users select the template.
      return <View style={{ width: 126, height: 76, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={s.small}>模板预览不可用</Text>
      </View>;
    }
    const info = diagnostic(area, this.state.failure.error);
    const description = info.code === 'SQLITE_FULL' ? '设备可用空间不足，请腾出空间后重试。'
      : info.stage === 'db-open' ? '本机数据库无法打开。请重试，不要清除应用数据。'
      : info.stage === 'db-read' ? '无法读取本机导图列表。请重试，不要清除应用数据。'
      : area === 'editor' ? '可以重试显示这张导图，或返回文件库。'
      : '首页加载遇到问题。请重试，若仍失败可长按复制下方诊断信息。';
    return <View style={[s.section, { flex: 1, justifyContent: 'center', backgroundColor: '#ffffff' }]}>
      <Text style={s.h2}>{area === 'editor' ? '导图暂时无法显示' : '文件库暂时无法打开'}</Text>
      <Text style={s.body}>{description}</Text>
      <Text selectable style={s.small}>Wmind {nativeApplicationVersion} ({nativeBuildVersion}) · {info.trace}</Text>
      <Pressable accessibilityRole="button" style={[s.card, { backgroundColor: teal, alignItems: 'center' }]}
        onPress={() => this.setState({ failure: null })}>
        <Text style={[s.body, { color: '#ffffff' }]}>重试</Text>
      </Pressable>
      {recover && <Pressable accessibilityRole="button" style={{ padding: 12, alignItems: 'center' }} onPress={recover}>
        <Text style={[s.body, { color: teal }]}>返回文件库</Text>
      </Pressable>}
    </View>;
  }
}
