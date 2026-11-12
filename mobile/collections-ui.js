import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { SourceIcon } from './source-icon';
import { adaptiveColor } from './lib/theme';
import { useThemedStyles } from './lib/theme';
import { HapticPressable as Pressable } from './components/HapticPressable';

const INK = () => adaptiveColor('#1d1d1f');
const MUTED = () => adaptiveColor('#777773');
const LINE = () => adaptiveColor('#dededb');

export function CollectionSheet({
  title,
  note,
  onClose,
  children,
  presentation = 'sheet',
}) {
  const styles = useThemedStyles(baseStyles);
  const isDialog = presentation === 'dialog';
  const content = (
    <>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons name="close" size={22} color={INK()} />
        </Pressable>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <ScrollView
        keyboardShouldPersistTaps="handled"
        style={isDialog ? styles.dialogChoices : styles.choices}
      >
        {children}
      </ScrollView>
    </>
  );
  return (
    <Modal
      visible
      transparent={isDialog}
      allowSwipeDismissal={!isDialog && Platform.OS === 'ios'}
      presentationStyle={
        isDialog
          ? 'overFullScreen'
          : Platform.OS === 'ios'
            ? 'pageSheet'
            : 'fullScreen'
      }
      animationType={isDialog ? 'fade' : 'slide'}
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <KeyboardAvoidingView
          style={styles.keyboardWrap}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {isDialog ? (
            <SafeAreaView style={styles.dialogOverlay}>
              <Pressable
                accessible={false}
                importantForAccessibility="no"
                onPress={onClose}
                style={styles.scrim}
              />
              <View
                accessibilityViewIsModal
                onAccessibilityEscape={onClose}
                style={styles.dialog}
              >
                {content}
              </View>
            </SafeAreaView>
          ) : (
            <SafeAreaView
              edges={['top', 'right', 'bottom', 'left']}
              style={styles.sheet}
            >
              {content}
            </SafeAreaView>
          )}
        </KeyboardAvoidingView>
      </SafeAreaProvider>
    </Modal>
  );
}

export function Choice({
  label,
  count,
  selected,
  onPress,
  action,
  icon,
  destructive = false,
}) {
  const styles = useThemedStyles(baseStyles);
  return (
    <View style={styles.choiceWrap}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={styles.choice}
      >
        {icon ? <View style={styles.choiceIcon}>{icon}</View> : null}
        <Text
          numberOfLines={1}
          style={[styles.choiceText, destructive && styles.destructiveText]}
        >
          {label}
        </Text>
        {count != null ? <Text style={styles.count}>{count}</Text> : null}
        {selected ? (
          <Ionicons name="checkmark" size={19} color={INK()} />
        ) : null}
      </Pressable>
      {action}
    </View>
  );
}

export function ListPicker({
  lists,
  items,
  selectedId,
  title,
  includeAll = false,
  allowDelete = false,
  onSelect,
  onCreate,
  onDelete,
  onClose,
  embedded = false,
}) {
  const styles = useThemedStyles(baseStyles);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const counts = new Map();
  items.forEach((item) =>
    counts.set(
      String(item.listId || '1'),
      (counts.get(String(item.listId || '1')) || 0) + 1,
    ),
  );

  const create = async () => {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) return;
    setBusy(true);
    setError('');
    try {
      const list = await onCreate(clean);
      onSelect(list.id);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await onDelete(deleting.id);
      if (selectedId === deleting.id) onSelect('1');
      else onClose();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  const content = (
    <>
      {creating ? (
        <>
          <TextInput
            autoFocus
            autoCapitalize="words"
            maxLength={40}
            placeholder="List name"
            placeholderTextColor={adaptiveColor('#8a8a86')}
            value={name}
            onChangeText={setName}
            onSubmitEditing={create}
            style={styles.input}
          />
          <View style={styles.actions}>
            <Pressable
              onPress={() => setCreating(false)}
              style={styles.secondary}
            >
              <Text style={styles.actionText}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={busy || !name.trim()}
              onPress={create}
              style={styles.primary}
            >
              <Text style={styles.primaryText}>Create list</Text>
            </Pressable>
          </View>
        </>
      ) : deleting ? (
        <View style={styles.actions}>
          <Pressable onPress={() => setDeleting(null)} style={styles.secondary}>
            <Text style={styles.actionText}>Cancel</Text>
          </Pressable>
          <Pressable disabled={busy} onPress={remove} style={styles.primary}>
            <Text style={styles.primaryText}>Delete list</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {includeAll ? (
            <Choice
              label="All items"
              count={items.length}
              selected={selectedId === 'all'}
              onPress={() => onSelect('all')}
            />
          ) : null}
          {lists.map((list) => (
            <Choice
              key={list.id}
              label={list.name}
              count={counts.get(list.id) || 0}
              selected={selectedId === list.id}
              onPress={() => onSelect(list.id)}
              action={
                allowDelete && !list.systemKey ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${list.name} list`}
                    onPress={() => setDeleting(list)}
                    style={styles.delete}
                  >
                    <Text style={styles.deleteText}>Delete</Text>
                  </Pressable>
                ) : null
              }
            />
          ))}
          <Choice label="+ New list" onPress={() => setCreating(true)} />
        </>
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </>
  );
  if (embedded) return content;
  return (
    <CollectionSheet
      title={
        deleting
          ? `Delete ${deleting.name}?`
          : creating
            ? 'New list'
            : title || (includeAll ? 'Choose a list' : 'Move to list')
      }
      note={
        deleting
          ? `${counts.get(deleting.id) || 0} items will move to Inbox.`
          : 'Each item belongs to one list.'
      }
      onClose={onClose}
    >
      {content}
    </CollectionSheet>
  );
}

export function TagPicker({
  tags,
  selected,
  mode,
  onToggle,
  onAdd,
  onClose,
  embedded = false,
}) {
  const styles = useThemedStyles(baseStyles);
  const [query, setQuery] = useState('');
  const normalized = query.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
  const matches = tags.filter(
    (tag) =>
      tag.name.toLowerCase().includes(normalized.toLowerCase()) &&
      (mode === 'filter' || !selected.includes(tag.name)),
  );
  const exact = tags.some(
    (tag) => tag.name.toLowerCase() === normalized.toLowerCase(),
  );
  const content = (
    <>
      <TextInput
        autoCapitalize="none"
        autoCorrect={false}
        placeholder="Search tags"
        placeholderTextColor={adaptiveColor('#8a8a86')}
        value={query}
        onChangeText={setQuery}
        style={styles.input}
      />
      {matches.map((tag) => (
        <Choice
          key={tag.id || tag.name}
          label={`#${tag.name}`}
          count={tag.itemCount}
          selected={mode === 'filter' && selected.includes(tag.name)}
          onPress={() =>
            mode === 'filter' ? onToggle(tag.name) : onAdd(tag.name)
          }
        />
      ))}
      {mode === 'add' && normalized && !exact ? (
        <Choice
          label={`Create #${normalized}`}
          onPress={() => onAdd(normalized)}
        />
      ) : null}
      {mode === 'filter' ? (
        <View style={styles.actions}>
          <Pressable
            style={styles.secondary}
            onPress={() => selected.forEach(onToggle)}
          >
            <Text style={styles.actionText}>Clear</Text>
          </Pressable>
          <Pressable style={styles.primary} onPress={onClose}>
            <Text style={styles.primaryText}>Done</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
  if (embedded) return content;
  return (
    <CollectionSheet
      title={mode === 'filter' ? 'Filter by tags' : 'Add a tag'}
      note={
        mode === 'filter'
          ? 'Selected tags match any item.'
          : 'Choose an existing tag or create a new one.'
      }
      onClose={onClose}
    >
      {content}
    </CollectionSheet>
  );
}

const LABELS = {
  substack: 'Substack',
  reddit: 'Reddit',
  threads: 'Threads',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  twitter: 'X',
  x: 'X',
};
export function platformLabel(value) {
  return (
    LABELS[value?.toLowerCase()] ||
    (value ? value[0].toUpperCase() + value.slice(1) : '')
  );
}

export function PlatformPicker({ platforms, selected, onSelect, onClose }) {
  return (
    <CollectionSheet title="Filter by platform" onClose={onClose}>
      <Choice
        label="Any platform"
        selected={selected === 'all'}
        onPress={() => onSelect('all')}
      />
      {platforms.map((platform) => (
        <Choice
          key={platform.id}
          label={platformLabel(platform.id)}
          icon={<SourceIcon platform={platform.id} />}
          count={platform.itemCount}
          selected={selected === platform.id}
          onPress={() => onSelect(platform.id)}
        />
      ))}
    </CollectionSheet>
  );
}

const baseStyles = StyleSheet.create({
  keyboardWrap: { flex: 1 },
  dialogOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  scrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  dialog: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '100%',
    flexShrink: 1,
    backgroundColor: adaptiveColor('#f7f7f5'),
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: LINE(),
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 16,
  },
  dialogChoices: { flexGrow: 0, flexShrink: 1 },
  pressed: { opacity: 0.6 },
  sheet: {
    flex: 1,
    backgroundColor: adaptiveColor('#f7f7f5'),
    paddingHorizontal: 20,
  },
  heading: {
    minHeight: 49,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { color: INK(), fontSize: 17, fontWeight: '600' },
  close: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  note: { color: MUTED(), fontSize: 12, lineHeight: 17, marginBottom: 10 },
  choices: { flex: 1 },
  choiceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: LINE(),
  },
  choice: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 3,
  },
  choiceIcon: { width: 20, alignItems: 'center' },
  choiceText: { flex: 1, color: INK(), fontSize: 14 },
  destructiveText: { color: adaptiveColor('#c94747') },
  count: { color: MUTED(), fontSize: 12 },
  delete: { padding: 10 },
  deleteText: { color: MUTED(), fontSize: 12 },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: LINE(),
    borderRadius: 9,
    paddingHorizontal: 12,
    color: INK(),
    backgroundColor: adaptiveColor('#f7f7f5'),
    marginVertical: 8,
  },
  actions: { flexDirection: 'row', gap: 9, paddingVertical: 14 },
  secondary: {
    flex: 1,
    minHeight: 40,
    borderWidth: 1,
    borderColor: LINE(),
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: INK(),
  },
  actionText: { color: INK(), fontSize: 13, fontWeight: '600' },
  primaryText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 13,
    fontWeight: '600',
  },
  error: { color: adaptiveColor('#a63d36'), fontSize: 12, paddingBottom: 12 },
});
