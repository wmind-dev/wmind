import type { ComponentRef, Ref } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import { HOME_HEADER_SIZE } from './libraryMotion';
import type { SearchScope } from './librarySearch';
import { strings } from './strings';
import { Button, useResponsive, useUI } from './ui';

export type LibrarySearchAnchor = { x: number; y: number };
type Props = {
  compact?: boolean; enabled?: boolean; autoFocus?: boolean; query: string; scope: SearchScope; onChange: (value: string) => void;
  inputRef?: Ref<ComponentRef<typeof TextInput>>; onFocus?: () => void; onBlur?: () => void; close?: () => void;
  scopeRef: Ref<ComponentRef<typeof View>>; showScopes: () => void; scopesOpen: boolean;
};
export function LibrarySearch({ compact, enabled = true, autoFocus = false, query, scope, onChange, inputRef, onFocus, onBlur, close,
  scopeRef, showScopes, scopesOpen }: Props) {
  const { s, colors, lang } = useUI();
  const { width, fontScale } = useResponsive();
  const t = strings[lang];
  const mode = scope === 'name' ? t.searchName : t.searchContent;
  const iconOnly = width < 285 || fontScale > 1.35;
  return <View style={[s.row, { flex: 1, minWidth: 0, height: HOME_HEADER_SIZE, borderRadius: HOME_HEADER_SIZE / 2,
    backgroundColor: compact ? undefined : colors.field }]} pointerEvents={enabled ? 'auto' : 'none'}
    importantForAccessibility={enabled ? 'auto' : 'no-hide-descendants'} accessibilityElementsHidden={!enabled}>
    <View ref={scopeRef} collapsable={false}>
      <Pressable accessibilityRole="button" accessibilityLabel={t.searchScope + ': ' + mode} accessibilityState={{ expanded: scopesOpen }}
        testID={compact ? 'home-search-compact-scope' : 'home-search-scope'} onPress={showScopes} style={({ pressed }) => [
          s.row, { gap: 3, paddingHorizontal: iconOnly ? 6 : 9, minHeight: 44, minWidth: 44, justifyContent: 'center',
            borderRadius: 22, backgroundColor: pressed ? colors.pressed : undefined },
        ]}>
        {iconOnly ? <Feather name={scope === 'name' ? 'tag' : 'align-left'} size={16} color={colors.ink} /> :
          <Text numberOfLines={1} style={[s.small, { color: colors.ink, fontWeight: '600' }]}>{mode}</Text>}
        <Feather name="chevron-down" size={12} color={colors.dim} />
      </Pressable>
    </View>
    {/* RN native autofocus runs at attachment. Keep the preview read-only
        during expansion, then mount an editable input once it's uncovered. */}
    <TextInput key={autoFocus ? 'focused' : 'display'} autoFocus={autoFocus}
      ref={inputRef} testID={compact ? 'home-search-compact-input' : 'home-search'}
      accessibilityLabel={t.search} editable={enabled} value={query} placeholder={t.searchShort} onChangeText={onChange}
      selectionColor={colors.accent} placeholderTextColor={colors.dim}
      onFocus={onFocus} onBlur={onBlur} autoCapitalize="none" autoCorrect={false} returnKeyType="search"
      style={[s.body, { flex: 1, minWidth: 0, minHeight: 44, paddingVertical: 2, paddingHorizontal: 1 }]} />
    {!!query && <Button label={t.clearSearch} testID={compact ? 'home-search-compact-clear' : 'home-search-clear'}
      icon="x" action={() => onChange('')} />}
    {close && <Button label={t.closeSearch} testID="home-search-compact-close" icon="chevron-left" action={close} />}
  </View>;
}

export function SearchScopeMenu({ anchor, scope, close, choose }: {
  anchor: LibrarySearchAnchor; scope: SearchScope; close: () => void; choose: (scope: SearchScope) => void;
}) {
  const { s, colors, lang } = useUI();
  const t = strings[lang];
  return <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 20 }]}>
    <Pressable accessible={false} importantForAccessibility="no" onPress={close} style={StyleSheet.absoluteFill} />
    <View testID="home-search-scope-menu" accessibilityViewIsModal style={[s.glass, { position: 'absolute', left: anchor.x, top: anchor.y + 4,
      minWidth: 146, maxWidth: '100%', borderRadius: 18, padding: 4, backgroundColor: colors.card }]}>
      {(['name', 'content'] as const).map(item => <Pressable key={item} accessibilityRole="radio"
        accessibilityState={{ checked: item === scope }} testID={'home-search-scope-' + item} onPress={() => choose(item)}
        style={({ pressed }) => [s.row, { minHeight: 44, paddingHorizontal: 12, borderRadius: 14, justifyContent: 'space-between', gap: 8,
          backgroundColor: pressed ? colors.pressed : undefined }]}>
        <Text style={s.body}>{item === 'name' ? t.searchName : t.searchContent}</Text>
        {item === scope && <Feather name="check" size={16} color={colors.accent} />}
      </Pressable>)}
    </View>
  </View>;
}
