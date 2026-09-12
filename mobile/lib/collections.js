import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createList as createRemoteList,
  deleteList as deleteRemoteList,
  getLists,
} from './api';

const KEY = 'saved-item-lists:v1';
export const BUILTIN_LISTS = [
  { id: '1', name: 'Inbox', systemKey: 'inbox' },
  { id: '2', name: 'Reading', systemKey: 'reading' },
  { id: '3', name: 'Saved', systemKey: 'saved' },
  { id: '4', name: 'Archived', systemKey: 'archived' },
];

export async function loadLists() {
  const cached = await AsyncStorage.getItem(KEY).catch(() => null);
  try {
    const lists = await getLists();
    await AsyncStorage.setItem(KEY, JSON.stringify(lists));
    return lists;
  } catch {
    if (!cached) return BUILTIN_LISTS;
    try {
      return JSON.parse(cached);
    } catch {
      return BUILTIN_LISTS;
    }
  }
}

export async function createList(name, current) {
  const list = await createRemoteList(name);
  const lists = [...current, list];
  await AsyncStorage.setItem(KEY, JSON.stringify(lists));
  return { list, lists };
}

export async function deleteList(id, current) {
  await deleteRemoteList(id);
  const lists = current.filter((list) => list.id !== id);
  await AsyncStorage.setItem(KEY, JSON.stringify(lists));
  return lists;
}
