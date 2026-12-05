/**
 * SearchHistory.ts — the searches shown under "Recent searches".
 *
 * Queries are stored masked, like the index (utils/DataMasking): an Aadhaar,
 * phone, account or PNR number typed in search is kept as "******3210".
 * Searching a saved query again finds the same papers, since search masks
 * the full number the same way before matching. Entries saved before
 * masking are masked the first time the history is read.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppLogger } from './AppLogger';
import { maskSensitiveData } from './DataMasking';

const HISTORY_KEY = 'search_history';
const MAX_HISTORY = 30;
/** A shorter search saved this recently was the same search, still being typed. */
const TYPING_WINDOW_MS = 2 * 60 * 1000;

/** One saved search-history entry. */
export interface SearchHistoryItem {
    query: string;
    timestamp: number; // epoch ms
    resultCount: number;
}

/** Load full search history (newest first) */
export const loadSearchHistory = async (): Promise<SearchHistoryItem[]> => {
    try {
        const raw = await AsyncStorage.getItem(HISTORY_KEY);
        const items: SearchHistoryItem[] = raw ? JSON.parse(raw) : [];
        // Saved by a build that kept queries as typed: mask them now, once.
        const masked = items.map(h => ({ ...h, query: maskSensitiveData(h.query) }));
        if (masked.some((h, i) => h.query !== items[i].query)) {
            await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(masked));
        }
        return masked;
    } catch (e) {
        AppLogger.warn('SearchHistory', 'Failed to load history', e);
        return [];
    }
};

/** Save a search query to history, masked (deduplicates + caps at MAX_HISTORY) */
export const saveSearch = async (query: string, resultCount: number): Promise<void> => {
    if (!query.trim()) return;
    try {
        const existing = await loadSearchHistory();
        const typed = query.trim().toLowerCase();
        const shown = maskSensitiveData(query.trim());
        const next = shown.toLowerCase();
        const now = Date.now();
        const filtered = existing.filter((h) => {
            const old = h.query.toLowerCase();
            // The same search again moves to the top.
            if (old === next) return false;
            // A slow typist pauses mid-word: "aad", then "aadha", then
            // "aadhaar". Keep the search they reached, not each step (also
            // when the full number masks: "98765" was a step to "******3210").
            return !((next.startsWith(old) || typed.startsWith(old)) && now - h.timestamp < TYPING_WINDOW_MS);
        });
        const updated: SearchHistoryItem[] = [
            { query: shown, timestamp: now, resultCount },
            ...filtered,
        ].slice(0, MAX_HISTORY);
        await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
    } catch (e) {
        AppLogger.error('SearchHistory', 'Failed to save search', e);
    }
};

/** Delete a single history item */
export const deleteSearchItem = async (query: string): Promise<void> => {
    try {
        const existing = await loadSearchHistory();
        const updated = existing.filter(
            h => h.query.toLowerCase() !== query.toLowerCase()
        );
        await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
    } catch (e) {
        AppLogger.error('SearchHistory', 'Failed to delete item', e);
    }
};

/** Clear all history */
export const clearSearchHistory = async (): Promise<void> => {
    try {
        await AsyncStorage.removeItem(HISTORY_KEY);
    } catch (e) {
        AppLogger.error('SearchHistory', 'Failed to clear history', e);
    }
};
