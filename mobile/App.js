import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { useIncomingShare } from 'expo-sharing';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  InputAccessoryView,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import {
  createSavedPayload,
  createSavedItem,
  deleteSavedItem,
  initializeLocalFirstSync,
  refreshSavedItems,
  stopLocalFirstSync,
  subscribeSavedItems,
  updateSavedItem,
} from './lib/local-first';
import {
  buildManualCapture,
  isPendingCaptureItem,
  retryCapturePayload,
  runCaptureEnrichment,
} from './lib/capture/pipeline.mjs';
import { buildShareCapture } from './lib/share-capture';
import { transcribeAudio } from './lib/supabase';

const editorAccessoryId = 'note-editor-accessory';

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function chooseSupportedSpeechLocale(preferredLocale, supportedLocales) {
  const normalize = (locale) => locale.replace('_', '-').toLowerCase();
  const normalizedPreferred = normalize(preferredLocale);
  const exactMatch = supportedLocales.find(
    (locale) => normalize(locale) === normalizedPreferred,
  );

  if (exactMatch) {
    return exactMatch;
  }

  const language = normalizedPreferred.split('-')[0];
  const commonFallbacks =
    language === 'en' ? ['en-US', 'en-GB'] : language === 'sv' ? ['sv-SE'] : [];

  for (const fallback of commonFallbacks) {
    const match = supportedLocales.find(
      (locale) => normalize(locale) === normalize(fallback),
    );
    if (match) {
      return match;
    }
  }

  return supportedLocales.find(
    (locale) => normalize(locale).split('-')[0] === language,
  );
}

function speechRecognitionError(error) {
  if (error.error === 'no-speech') {
    return {
      title: 'No speech found',
      message: 'Try recording again and speak clearly.',
    };
  }

  if (error.error === 'language-not-supported') {
    return {
      title: 'Language unavailable',
      message:
        'On-device transcription is unavailable for this language. Try Groq Cloud instead.',
    };
  }

  if (error.error === 'not-allowed') {
    return {
      title: 'Microphone access needed',
      message: 'Allow microphone access in Settings, then try again.',
    };
  }

  return {
    title: 'Transcription stopped',
    message:
      'On-device transcription could not continue. Try again or use Groq Cloud.',
  };
}

function formatNoteDate(value) {
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function NotePreview({ item, onPress }) {
  const text = item.payload?.text?.trim() || 'Untitled';
  const tags = item.tags || [];
  const isSynced = item._syncStatus === 'synced';
  const syncFailed = item._syncStatus === 'failed';
  const enrichmentState = item.payload?.jobs?.enrichment?.state;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open note: ${text}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.noteCard,
        pressed && styles.noteCardPressed,
      ]}
    >
      <Text style={styles.noteText} numberOfLines={4}>
        {text}
      </Text>
      {enrichmentState && (
        <Text style={styles.enrichmentState}>
          Context: {enrichmentState.replace('_', ' ')}
        </Text>
      )}
      {tags.length > 0 && (
        <Text ellipsizeMode="tail" numberOfLines={1} style={styles.noteTags}>
          {tags.map((tag) => `#${tag}`).join('  ')}
        </Text>
      )}
      <View style={styles.noteMeta}>
        <Text style={styles.noteDate}>{formatNoteDate(item.created_at)}</Text>
        <View
          accessibilityLabel={
            isSynced
              ? 'Synced with cloud'
              : syncFailed
                ? 'Cloud sync failed'
                : 'Waiting to sync'
          }
          accessibilityRole="text"
          style={styles.syncStatus}
        >
          <View
            style={[
              styles.syncDot,
              isSynced
                ? styles.syncDotSynced
                : syncFailed
                  ? styles.syncDotFailed
                  : styles.syncDotPending,
            ]}
          />
          <Text style={styles.syncText}>
            {isSynced ? 'Synced' : syncFailed ? 'Sync failed' : 'Syncing'}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function HomeScreen({ items, loading, error, onAdd, onOpen, onRefresh }) {
  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.homeHeader}>
        <Text style={styles.title}>Saved items</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add new saved item"
          hitSlop={8}
          onPress={onAdd}
          style={({ pressed }) => [
            styles.addButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.addButtonText}>Add new</Text>
        </Pressable>
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centerContent}>
          <ActivityIndicator color="#171717" />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item._localId}
          renderItem={({ item }) => (
            <NotePreview item={item} onPress={() => onOpen(item)} />
          )}
          contentContainerStyle={
            items.length === 0 ? styles.emptyList : styles.list
          }
          refreshing={loading}
          onRefresh={onRefresh}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {error ? 'Could not load items' : 'Nothing saved yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {error || 'Tap Add new and start writing.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function CapturedContext({ payload }) {
  if (payload?.kind !== 'share_capture') {
    return null;
  }

  const job = payload.jobs?.enrichment;
  const content = payload.content;
  const media = payload.media || [];
  const transcript = payload.transcript;

  return (
    <View style={styles.contextArea}>
      <Text style={styles.contextHeading}>All captured context</Text>
      <Text selectable style={styles.contextMeta}>
        Enrichment: {job?.state || 'not scheduled'}
        {job?.attempts ? ` · ${job.attempts} attempt(s)` : ''}
        {job?.error?.message ? `\nError: ${job.error.message}` : ''}
      </Text>

      {content && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Extracted content</Text>
          <Text selectable style={styles.contextText}>
            {[
              content.title,
              content.author ? `Author: ${content.author}` : null,
              content.publishedAt ? `Published: ${content.publishedAt}` : null,
              content.durationSeconds
                ? `Duration: ${content.durationSeconds}s`
                : null,
              Object.keys(content.stats || {}).length
                ? `Stats: ${JSON.stringify(content.stats)}`
                : null,
              content.body,
            ]
              .filter(Boolean)
              .join('\n\n')}
          </Text>
        </View>
      )}

      {media.length > 0 && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Media ({media.length})</Text>
          {media.map((entry, index) => (
            <View key={`${entry.remoteUrl}-${index}`} style={styles.mediaItem}>
              {(entry.kind === 'video'
                ? entry.thumbnailUrl
                : entry.kind === 'audio'
                  ? null
                  : entry.remoteUrl) && (
                <Image
                  accessibilityLabel={entry.altText || `Media ${index + 1}`}
                  resizeMode="contain"
                  source={{
                    uri:
                      entry.kind === 'video'
                        ? entry.thumbnailUrl
                        : entry.remoteUrl,
                  }}
                  style={styles.contextImage}
                />
              )}
              <Text selectable style={styles.contextUrl}>
                {entry.kind} #{index + 1}\n{entry.remoteUrl}
              </Text>
            </View>
          ))}
        </View>
      )}

      {transcript && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>
            Transcript · {transcript.state}
          </Text>
          <Text selectable style={styles.contextText}>
            {transcript.text || transcript.reason || 'No transcript text.'}
          </Text>
        </View>
      )}

      {(payload.relations || []).length > 0 && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Related items</Text>
          <Text selectable style={styles.contextCode}>
            {JSON.stringify(
              payload.related_items?.length
                ? payload.related_items
                : payload.relations,
              null,
              2,
            )}
          </Text>
        </View>
      )}

      <View style={styles.contextSection}>
        <Text style={styles.contextLabel}>Raw structured payload</Text>
        <Text selectable style={styles.contextCode}>
          {JSON.stringify(payload, null, 2)}
        </Text>
      </View>
    </View>
  );
}

function DetailScreen({ item, onBack, onDelete, onEdit, onRetry, onUpdate }) {
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState('');
  const [savingTag, setSavingTag] = useState(false);
  const tags = item.tags || [];
  const text = item.payload?.text?.trim() || 'Untitled';

  const saveTags = async (nextTags) => {
    setSavingTag(true);
    try {
      const updatedItem = await updateSavedItem(item, { tags: nextTags });
      onUpdate(updatedItem);
      return true;
    } catch (saveError) {
      Alert.alert('Could not update tags', saveError.message);
      return false;
    } finally {
      setSavingTag(false);
    }
  };

  const addTag = async () => {
    const tag = tagText.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (!tag || savingTag) {
      return;
    }

    if (
      tags.some((currentTag) => currentTag.toLowerCase() === tag.toLowerCase())
    ) {
      setTagText('');
      setAddingTag(false);
      return;
    }

    if (await saveTags([...tags, tag])) {
      setTagText('');
      setAddingTag(false);
    }
  };

  const removeTag = async (tag) => {
    if (savingTag) {
      return;
    }
    await saveTags(tags.filter((currentTag) => currentTag !== tag));
  };

  const confirmDelete = () => {
    Alert.alert('Delete note?', 'This note will be permanently deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteSavedItem(item);
            onDelete(item._localId);
          } catch (deleteError) {
            Alert.alert('Could not delete', deleteError.message);
          }
        },
      },
    ]);
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.detailHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to saved items"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.detailIconButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons color="#333330" name="chevron-back" size={24} />
        </Pressable>
        <Text style={styles.detailTitle}>Note</Text>
        <View style={styles.detailActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit note"
            hitSlop={8}
            onPress={onEdit}
            style={({ pressed }) => [
              styles.detailIconButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color="#333330" name="pencil-outline" size={21} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete note"
            hitSlop={8}
            onPress={confirmDelete}
            style={({ pressed }) => [
              styles.detailIconButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color="#a63d36" name="trash-outline" size={21} />
          </Pressable>
        </View>
      </View>

      <View style={styles.tagArea}>
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tagRow}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add tag"
            disabled={savingTag}
            onPress={() => setAddingTag(true)}
            style={({ pressed }) => [
              styles.addTagButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color="#52524f" name="add" size={18} />
          </Pressable>
          {tags.map((tag) => (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${tag} tag`}
              disabled={savingTag}
              onPress={() => removeTag(tag)}
              style={({ pressed }) => [
                styles.tagChip,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text numberOfLines={1} style={styles.tagChipText}>
                #{tag}
              </Text>
              <Ionicons color="#777773" name="close" size={14} />
            </Pressable>
          ))}
        </ScrollView>

        {addingTag && (
          <View style={styles.tagInputRow}>
            <TextInput
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              maxLength={32}
              onChangeText={setTagText}
              onSubmitEditing={addTag}
              placeholder="Tag name"
              placeholderTextColor="#a3a3a0"
              returnKeyType="done"
              style={styles.tagInput}
              value={tagText}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel adding tag"
              hitSlop={8}
              onPress={() => {
                setAddingTag(false);
                setTagText('');
              }}
              style={({ pressed }) => [
                styles.smallIconButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons color="#777773" name="close" size={19} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save tag"
              disabled={!tagText.trim() || savingTag}
              hitSlop={8}
              onPress={addTag}
              style={({ pressed }) => [
                styles.smallIconButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={!tagText.trim() || savingTag ? '#b5b5b1' : '#333330'}
                name="checkmark"
                size={20}
              />
            </Pressable>
          </View>
        )}
      </View>

      <ScrollView contentContainerStyle={styles.detailContent}>
        <Text selectable style={styles.detailText}>
          {text}
        </Text>
        {item.payload?.jobs?.enrichment?.state === 'failed' && (
          <Pressable
            accessibilityRole="button"
            onPress={onRetry}
            style={({ pressed }) => [
              styles.retryButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.retryButtonText}>Retry captured context</Text>
          </Pressable>
        )}
        <CapturedContext payload={item.payload} />
        {item._syncError && (
          <Text selectable style={styles.syncErrorText}>
            Cloud sync failed: {item._syncError}
          </Text>
        )}
        <Text style={styles.detailDate}>
          Updated {formatNoteDate(item.updated_at || item.created_at)}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function EditorScreen({ item, onClose, onSaved }) {
  const initialText = item?.payload?.text || '';
  const [text, setText] = useState(initialText);
  const [selection, setSelection] = useState({
    start: initialText.length,
    end: initialText.length,
  });
  const [saving, setSaving] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState('idle');
  const [recordingMode, setRecordingMode] = useState(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const inputRef = useRef(null);
  const textRef = useRef(initialText);
  const selectionRef = useRef({
    start: initialText.length,
    end: initialText.length,
  });
  const inputFocusedRef = useRef(true);
  const recordingModeRef = useRef(null);
  const cancelingRef = useRef(false);
  const localRecognitionFailedRef = useRef(false);
  const localFinalTranscriptRef = useRef([]);
  const localInterimTranscriptRef = useRef('');
  const cloudRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const updateText = (value) => {
    textRef.current = value;
    setText(value);
  };

  const updateSelection = (nextSelection) => {
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
  };

  const resetRecording = useCallback(() => {
    recordingModeRef.current = null;
    cancelingRef.current = false;
    localRecognitionFailedRef.current = false;
    localFinalTranscriptRef.current = [];
    localInterimTranscriptRef.current = '';
    setRecordingMode(null);
    setRecordingStatus('idle');
    setRecordingSeconds(0);
  }, []);

  const insertTranscript = useCallback((transcript) => {
    const cleanTranscript = transcript.trim();
    if (!cleanTranscript) {
      Alert.alert('No speech found', 'Try recording again and speak clearly.');
      return;
    }

    const currentText = textRef.current;
    const currentSelection = inputFocusedRef.current
      ? selectionRef.current
      : { start: currentText.length, end: currentText.length };
    const start = Math.min(currentSelection.start, currentText.length);
    const end = Math.min(currentSelection.end, currentText.length);
    const before = currentText.slice(0, start);
    const after = currentText.slice(end);
    const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
    const trailingSpace = after && !/^\s/.test(after) ? ' ' : '';
    const inserted = `${leadingSpace}${cleanTranscript}${trailingSpace}`;
    const nextCursor =
      before.length + leadingSpace.length + cleanTranscript.length;

    updateText(`${before}${inserted}${after}`);
    updateSelection({ start: nextCursor, end: nextCursor });
  }, []);

  useSpeechRecognitionEvent('result', (event) => {
    if (recordingModeRef.current !== 'local') {
      return;
    }

    const transcript = event.results[0]?.transcript?.trim() || '';
    if (!transcript) {
      return;
    }

    if (event.isFinal) {
      localFinalTranscriptRef.current.push(transcript);
      localInterimTranscriptRef.current = '';
    } else {
      localInterimTranscriptRef.current = transcript;
    }
  });

  useSpeechRecognitionEvent('end', () => {
    if (recordingModeRef.current !== 'local') {
      return;
    }

    if (!cancelingRef.current && !localRecognitionFailedRef.current) {
      const transcript = [
        ...localFinalTranscriptRef.current,
        localInterimTranscriptRef.current,
      ]
        .filter(Boolean)
        .join(' ');
      insertTranscript(transcript);
    }

    resetRecording();
  });

  useSpeechRecognitionEvent('error', (event) => {
    if (
      recordingModeRef.current !== 'local' ||
      cancelingRef.current ||
      event.error === 'aborted'
    ) {
      return;
    }

    localRecognitionFailedRef.current = true;
    const alert = speechRecognitionError(event);
    Alert.alert(alert.title, alert.message);
  });

  useEffect(() => {
    if (recordingStatus !== 'recording') {
      return undefined;
    }

    const timer = setInterval(() => {
      setRecordingSeconds((seconds) => seconds + 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [recordingStatus]);

  useEffect(
    () => () => {
      if (recordingModeRef.current === 'local') {
        cancelingRef.current = true;
        ExpoSpeechRecognitionModule.abort();
      } else if (recordingModeRef.current === 'cloud') {
        cloudRecorder.stop().catch(() => {});
      }
    },
    [cloudRecorder],
  );

  const insertTab = () => {
    const cursor = selection.start;
    const nextText = `${text.slice(0, cursor)}\t${text.slice(selection.end)}`;
    const nextCursor = cursor + 1;

    updateText(nextText);
    updateSelection({ start: nextCursor, end: nextCursor });
    inputRef.current?.focus();
  };

  const startLocalRecording = async () => {
    setRecordingMode('local');
    setRecordingStatus('starting');

    try {
      if (!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
        throw new Error('On-device speech recognition is not available here.');
      }

      const permission =
        await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync();
      if (!permission.granted) {
        throw new Error('Microphone access is needed to record locally.');
      }

      const preferredLocale = Intl.DateTimeFormat().resolvedOptions().locale;
      const { locales } = await ExpoSpeechRecognitionModule.getSupportedLocales(
        {},
      );
      const speechLocale = chooseSupportedSpeechLocale(
        preferredLocale,
        locales,
      );

      if (!speechLocale) {
        throw new Error(
          'On-device transcription is unavailable for your device language. Try Groq Cloud instead.',
        );
      }

      localFinalTranscriptRef.current = [];
      localInterimTranscriptRef.current = '';
      localRecognitionFailedRef.current = false;
      cancelingRef.current = false;
      recordingModeRef.current = 'local';
      setRecordingMode('local');
      setRecordingSeconds(0);

      ExpoSpeechRecognitionModule.start({
        lang: speechLocale,
        interimResults: true,
        continuous: true,
        requiresOnDeviceRecognition: true,
        addsPunctuation: true,
      });
      setRecordingStatus('recording');
    } catch (error) {
      resetRecording();
      Alert.alert('Could not start recording', error.message);
    }
  };

  const startCloudRecording = async () => {
    setRecordingMode('cloud');
    setRecordingStatus('starting');

    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new Error('Microphone access is needed to record.');
      }

      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      await cloudRecorder.prepareToRecordAsync();
      cloudRecorder.record();

      cancelingRef.current = false;
      recordingModeRef.current = 'cloud';
      setRecordingMode('cloud');
      setRecordingSeconds(0);
      setRecordingStatus('recording');
    } catch (error) {
      resetRecording();
      Alert.alert('Could not start recording', error.message);
    }
  };

  const chooseRecordingMode = () => {
    if (recordingStatus !== 'idle') {
      return;
    }

    Alert.alert(
      'Transcribe with',
      'On-device stays on this phone. Groq Cloud uploads this recording to Groq for transcription.',
      [
        { text: 'On-device', onPress: startLocalRecording },
        { text: 'Groq Cloud', onPress: startCloudRecording },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  };

  const stopRecording = async () => {
    if (recordingStatus !== 'recording') {
      return;
    }

    setRecordingStatus('processing');

    if (recordingModeRef.current === 'local') {
      ExpoSpeechRecognitionModule.stop();
      return;
    }

    try {
      await cloudRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!cloudRecorder.uri) {
        throw new Error('The recording could not be read.');
      }
      const transcript = await transcribeAudio(cloudRecorder.uri);
      insertTranscript(transcript);
    } catch (error) {
      Alert.alert('Could not transcribe', error.message);
    } finally {
      resetRecording();
    }
  };

  const cancelRecording = (afterCancel) => {
    Alert.alert(
      'Cancel recording?',
      'Are you sure you want to cancel this recording? It will not be transcribed.',
      [
        { text: 'Keep recording', style: 'cancel' },
        {
          text: 'Cancel recording',
          style: 'destructive',
          onPress: async () => {
            cancelingRef.current = true;

            if (recordingModeRef.current === 'local') {
              ExpoSpeechRecognitionModule.abort();
              resetRecording();
            } else {
              try {
                await cloudRecorder.stop();
                await setAudioModeAsync({ allowsRecording: false });
              } catch {
                // The recording may already have stopped.
              }
              resetRecording();
            }

            afterCancel?.();
          },
        },
      ],
    );
  };

  const closeEditor = () => {
    if (recordingStatus === 'recording') {
      cancelRecording(onClose);
      return;
    }

    if (recordingStatus === 'processing' || recordingStatus === 'starting') {
      return;
    }

    onClose();
  };

  const save = async () => {
    if (!text.trim() || saving) {
      return;
    }

    setSaving(true);
    try {
      const manualCapture = item ? null : buildManualCapture(text);
      const savedItem = item
        ? await updateSavedItem(item, { text })
        : manualCapture
          ? await createSavedPayload(manualCapture)
          : await createSavedItem(text);
      onSaved(savedItem);
    } catch (saveError) {
      setSaving(false);
      Alert.alert('Could not save', saveError.message);
    }
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <KeyboardAvoidingView
        style={styles.editor}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.editorHeader}>
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            disabled={
              recordingStatus === 'starting' || recordingStatus === 'processing'
            }
            onPress={closeEditor}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.headerButtonText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!text.trim() || saving || recordingStatus !== 'idle'}
            hitSlop={10}
            onPress={save}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text
              style={[
                styles.saveText,
                (!text.trim() || saving || recordingStatus !== 'idle') &&
                  styles.disabledText,
              ]}
            >
              {saving ? 'Saving…' : 'Save'}
            </Text>
          </Pressable>
        </View>

        <TextInput
          ref={inputRef}
          autoFocus
          multiline
          scrollEnabled
          textAlignVertical="top"
          inputAccessoryViewID={
            Platform.OS === 'ios' ? editorAccessoryId : undefined
          }
          placeholder="Start writing…"
          placeholderTextColor="#a3a3a3"
          value={text}
          onChangeText={updateText}
          selection={selection}
          onFocus={() => {
            inputFocusedRef.current = true;
          }}
          onBlur={() => {
            inputFocusedRef.current = false;
          }}
          onSelectionChange={({ nativeEvent }) =>
            updateSelection(nativeEvent.selection)
          }
          style={styles.input}
        />

        {recordingStatus !== 'idle' && (
          <View style={styles.recordingBar}>
            <View style={styles.recordingInfo}>
              {recordingStatus === 'recording' ? (
                <View style={styles.recordingDot} />
              ) : (
                <ActivityIndicator color="#52524f" size="small" />
              )}
              <View>
                <Text style={styles.recordingTitle}>
                  {recordingStatus === 'recording'
                    ? `Recording · ${formatDuration(recordingSeconds)}`
                    : recordingStatus === 'starting'
                      ? 'Starting…'
                      : 'Transcribing…'}
                </Text>
                <Text style={styles.recordingMode}>
                  {recordingMode === 'cloud' ? 'Groq Cloud' : 'On-device'}
                </Text>
              </View>
            </View>

            {recordingStatus === 'recording' && (
              <View style={styles.recordingActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel recording"
                  hitSlop={8}
                  onPress={() => cancelRecording()}
                  style={({ pressed }) => [
                    styles.recordingAction,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.cancelRecordingText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop recording and transcribe"
                  hitSlop={8}
                  onPress={stopRecording}
                  style={({ pressed }) => [
                    styles.stopButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <View style={styles.stopSquare} />
                  <Text style={styles.stopButtonText}>Stop</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {Platform.OS === 'android' && (
          <View style={styles.keyboardToolbar}>
            <EditorToolbar
              recordingDisabled={recordingStatus !== 'idle'}
              onInsertTab={insertTab}
              onRecord={chooseRecordingMode}
            />
          </View>
        )}

        {Platform.OS === 'ios' && (
          <InputAccessoryView
            nativeID={editorAccessoryId}
            backgroundColor="#f5f5f4"
          >
            <View style={styles.keyboardToolbar}>
              <EditorToolbar
                recordingDisabled={recordingStatus !== 'idle'}
                onInsertTab={insertTab}
                onRecord={chooseRecordingMode}
              />
            </View>
          </InputAccessoryView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function EditorToolbar({ recordingDisabled, onInsertTab, onRecord }) {
  return (
    <>
      <View style={styles.toolbarGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Insert tab"
          onPress={onInsertTab}
          style={({ pressed }) => [
            styles.toolbarButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.tabButtonText}>Tab</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start voice transcription"
          disabled={recordingDisabled}
          onPress={onRecord}
          style={({ pressed }) => [
            styles.iconButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons
            color={recordingDisabled ? '#b5b5b1' : '#333330'}
            name="mic-outline"
            size={21}
          />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hide keyboard"
        onPress={Keyboard.dismiss}
        style={({ pressed }) => [
          styles.iconButton,
          pressed && styles.buttonPressed,
        ]}
      >
        <Ionicons color="#333330" name="chevron-down" size={22} />
      </Pressable>
    </>
  );
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const [items, setItems] = useState([]);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const handledShareRef = useRef(null);
  const enrichingShareRef = useRef(new Set());
  const {
    clearSharedPayloads,
    error: incomingShareError,
    isResolving,
    refreshSharePayloads,
    resolvedSharedPayloads,
    sharedPayloads,
  } = useIncomingShare();

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await refreshSavedItems();
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeSavedItems((savedItems) => {
      if (active) {
        setItems(savedItems);
      }
    });

    initializeLocalFirstSync()
      .then((savedItems) => {
        if (active) {
          setItems(savedItems);
        }
      })
      .catch((loadError) => {
        if (active) {
          setError(loadError.message);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
      unsubscribe();
      stopLocalFirstSync();
    };
  }, []);

  useEffect(() => {
    if (sharedPayloads.length === 0) {
      handledShareRef.current = null;
      return;
    }
    if (isResolving) {
      return;
    }

    const fingerprint = JSON.stringify(
      sharedPayloads.map(({ mimeType, shareType, value }) => ({
        mimeType,
        shareType,
        value,
      })),
    );
    if (handledShareRef.current === fingerprint) {
      return;
    }
    handledShareRef.current = fingerprint;
    const payload = buildShareCapture({
      sharedPayloads,
      resolvedSharedPayloads,
      error: incomingShareError,
    });

    createSavedPayload(payload)
      .then((savedItem) => {
        setItems((current) =>
          current.some((item) => item._localId === savedItem._localId)
            ? current
            : [savedItem, ...current],
        );
        setSelectedItemId(null);
        setScreen('home');
        clearSharedPayloads();
        refreshSharePayloads().catch(() => {});
      })
      .catch((saveError) => {
        handledShareRef.current = null;
        setError(`Could not save shared payload: ${saveError.message}`);
      });
  }, [
    clearSharedPayloads,
    incomingShareError,
    isResolving,
    refreshSharePayloads,
    resolvedSharedPayloads,
    sharedPayloads,
  ]);

  useEffect(() => {
    const item = items.find(
      (candidate) =>
        isPendingCaptureItem(candidate) &&
        !enrichingShareRef.current.has(candidate._localId),
    );
    if (!item) {
      return;
    }

    enrichingShareRef.current.add(item._localId);
    runCaptureEnrichment(item, updateSavedItem)
      .catch((enrichmentError) => {
        setError(`Could not add captured context: ${enrichmentError.message}`);
      })
      .finally(() => {
        enrichingShareRef.current.delete(item._localId);
      });
  }, [items]);

  const selectedItem = items.find((item) => item._localId === selectedItemId);

  const replaceItem = (updatedItem) => {
    setItems((current) =>
      current.map((item) =>
        item._localId === updatedItem._localId ? updatedItem : item,
      ),
    );
  };

  const handleSaved = (savedItem) => {
    if (selectedItemId === null) {
      setScreen('home');
      return;
    }

    replaceItem(savedItem);
    setScreen('detail');
  };

  const openItem = (item) => {
    setSelectedItemId(item._localId);
    setScreen('detail');
  };

  const addItem = () => {
    setSelectedItemId(null);
    setScreen('editor');
  };

  const retryEnrichment = async (item) => {
    try {
      const updatedItem = await updateSavedItem(item, {
        payload: retryCapturePayload(item.payload),
      });
      replaceItem(updatedItem);
    } catch (retryError) {
      Alert.alert('Could not retry', retryError.message);
    }
  };

  const deleteItem = (id) => {
    setItems((current) => current.filter((item) => item.id !== id));
    setSelectedItemId(null);
    setScreen('home');
  };

  return (
    <SafeAreaProvider>
      {screen === 'home' ? (
        <HomeScreen
          items={items}
          loading={loading}
          error={error}
          onAdd={addItem}
          onOpen={openItem}
          onRefresh={loadItems}
        />
      ) : screen === 'detail' && selectedItem ? (
        <DetailScreen
          item={selectedItem}
          onBack={() => setScreen('home')}
          onDelete={deleteItem}
          onEdit={() => setScreen('editor')}
          onRetry={() => retryEnrichment(selectedItem)}
          onUpdate={replaceItem}
        />
      ) : (
        <EditorScreen
          item={selectedItem}
          onClose={() => setScreen(selectedItem ? 'detail' : 'home')}
          onSaved={handleSaved}
        />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#fafaf9',
  },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
  },
  title: {
    color: '#171717',
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  addButton: {
    borderRadius: 999,
    backgroundColor: '#171717',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  addButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  buttonPressed: {
    opacity: 0.55,
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  emptyList: {
    flexGrow: 1,
  },
  noteCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#dededb',
    borderRadius: 14,
    backgroundColor: '#ffffff',
    padding: 16,
  },
  noteCardPressed: {
    backgroundColor: '#f4f4f2',
  },
  noteText: {
    color: '#262626',
    fontSize: 16,
    lineHeight: 23,
  },
  enrichmentState: {
    color: '#656560',
    fontSize: 12,
    marginTop: 8,
    textTransform: 'capitalize',
  },
  noteDate: {
    color: '#8a8a86',
    fontSize: 12,
  },
  noteMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  syncStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  syncDotSynced: {
    backgroundColor: '#2f8f4e',
  },
  syncDotPending: {
    backgroundColor: '#d97706',
  },
  syncDotFailed: {
    backgroundColor: '#d64545',
  },
  syncText: {
    color: '#8a8a86',
    fontSize: 12,
  },
  noteTags: {
    color: '#656560',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
    paddingBottom: 50,
  },
  emptyTitle: {
    color: '#40403d',
    fontSize: 17,
    fontWeight: '600',
  },
  emptyBody: {
    color: '#8a8a86',
    fontSize: 15,
    lineHeight: 21,
    marginTop: 6,
    textAlign: 'center',
  },
  detailHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dededb',
    paddingHorizontal: 8,
  },
  detailTitle: {
    position: 'absolute',
    left: 88,
    right: 88,
    color: '#333330',
    fontSize: 16,
    fontWeight: '650',
    textAlign: 'center',
  },
  detailActions: {
    flexDirection: 'row',
  },
  detailIconButton: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagArea: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e5e2',
  },
  tagRow: {
    minHeight: 50,
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  addTagButton: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#cececa',
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  tagChip: {
    maxWidth: 180,
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: '#ededeb',
    paddingLeft: 10,
    paddingRight: 7,
  },
  tagChipText: {
    flexShrink: 1,
    color: '#555551',
    fontSize: 12,
    fontWeight: '600',
  },
  tagInputRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  tagInput: {
    flex: 1,
    height: 38,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#cececa',
    borderRadius: 10,
    backgroundColor: '#ffffff',
    color: '#262626',
    fontSize: 15,
    paddingHorizontal: 11,
  },
  smallIconButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailContent: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 32,
  },
  detailText: {
    flex: 1,
    color: '#262626',
    fontSize: 18,
    lineHeight: 28,
  },
  detailDate: {
    color: '#8a8a86',
    fontSize: 12,
    marginTop: 28,
  },
  retryButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    backgroundColor: '#171717',
    marginTop: 18,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
  },
  contextArea: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#d6d6d2',
    marginTop: 24,
    paddingTop: 20,
  },
  contextHeading: {
    color: '#171717',
    fontSize: 20,
    fontWeight: '700',
  },
  contextMeta: {
    color: '#656560',
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
  },
  contextSection: {
    marginTop: 22,
  },
  contextLabel: {
    color: '#52524f',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  contextText: {
    color: '#262626',
    fontSize: 15,
    lineHeight: 22,
  },
  contextCode: {
    borderRadius: 8,
    backgroundColor: '#eeeeeb',
    color: '#333330',
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 11,
    lineHeight: 16,
    padding: 12,
  },
  mediaItem: {
    marginBottom: 16,
  },
  contextImage: {
    width: '100%',
    height: 240,
    borderRadius: 8,
    backgroundColor: '#eeeeeb',
  },
  contextUrl: {
    color: '#656560',
    fontSize: 11,
    lineHeight: 16,
    marginTop: 6,
  },
  syncErrorText: {
    color: '#a63d36',
    fontSize: 12,
    lineHeight: 18,
    marginTop: 18,
  },
  editor: {
    flex: 1,
  },
  editorHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dededb',
    paddingHorizontal: 10,
  },
  headerButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  headerButtonText: {
    color: '#52524f',
    fontSize: 16,
  },
  saveText: {
    color: '#171717',
    fontSize: 16,
    fontWeight: '700',
  },
  disabledText: {
    color: '#b5b5b1',
  },
  input: {
    flex: 1,
    color: '#262626',
    fontSize: 18,
    lineHeight: 28,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 30,
  },
  keyboardToolbar: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#d6d6d2',
    backgroundColor: '#f5f5f4',
    paddingHorizontal: 10,
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toolbarButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  iconButton: {
    width: 42,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonText: {
    color: '#333330',
    fontSize: 15,
    fontWeight: '600',
  },
  recordingBar: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dededb',
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  recordingInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  recordingDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    backgroundColor: '#dc2626',
  },
  recordingTitle: {
    color: '#262626',
    fontSize: 14,
    fontWeight: '650',
  },
  recordingMode: {
    color: '#8a8a86',
    fontSize: 11,
    marginTop: 1,
  },
  recordingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  recordingAction: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  cancelRecordingText: {
    color: '#73736f',
    fontSize: 14,
    fontWeight: '600',
  },
  stopButton: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: '#171717',
    paddingHorizontal: 12,
  },
  stopSquare: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: '#ffffff',
  },
  stopButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
