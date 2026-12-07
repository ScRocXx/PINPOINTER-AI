import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    CHECK_EVERY, FEW_LATIN_CHARS, LEARN_PHOTOS, __resetScriptPlanner, nextPlan, nextPlans, planFor, plansFor, recordResult,
    withResult,
} from '../ScriptPlanner';

const BOTH = { scripts: ['latin', 'devanagari'] };
const LATIN_FIRST = { scripts: ['latin'], fallbackScript: 'devanagari', fallbackBelowChars: FEW_LATIN_CHARS };

describe('planFor', () => {
    it('reads with both while it learns the gallery', () => {
        expect(planFor({ planned: 5, checked: 5, withDevanagari: 0 })).toEqual(BOTH);
    });

    it('keeps both for a gallery with Hindi in it', () => {
        expect(planFor({ planned: 301, checked: 200, withDevanagari: 10 })).toEqual(BOTH);
    });

    it('reads an English gallery with Latin, Devanagari only when Latin finds little', () => {
        expect(planFor({ planned: 301, checked: 200, withDevanagari: 1 })).toEqual(LATIN_FIRST);
    });

    it('still checks with both every so often', () => {
        expect(planFor({ planned: 300, checked: 200, withDevanagari: 1 })).toEqual(BOTH);
        expect(300 % CHECK_EVERY).toBe(0);
    });
});

describe('plansFor: a round planned together', () => {
    it('plans each photo as planFor would, counting on from the photos planned so far', () => {
        const stats = { planned: 2 * CHECK_EVERY - 2, checked: 200, withDevanagari: 1 };
        expect(plansFor(stats, 4)).toEqual([LATIN_FIRST, LATIN_FIRST, BOTH, LATIN_FIRST]);
    });

    it('a gallery still being learned is read both ways for the whole round', () => {
        expect(plansFor({ planned: 90, checked: 90, withDevanagari: 0 }, 3)).toEqual([BOTH, BOTH, BOTH]);
        expect(plansFor({ planned: 90, checked: 90, withDevanagari: 0 }, 0)).toEqual([]);
    });

    it('nextPlans reads the saved counts', async () => {
        __resetScriptPlanner();
        await AsyncStorage.setItem('ocr_script_stats', JSON.stringify({ planned: CHECK_EVERY * 30 + 1, checked: 300, withDevanagari: 0 }));
        expect(await nextPlans(2)).toEqual([LATIN_FIRST, LATIN_FIRST]);
        __resetScriptPlanner();
        await AsyncStorage.removeItem('ocr_script_stats');
    });
});

describe('withResult', () => {
    it('counts photos, Devanagari passes, and Devanagari found', () => {
        let s = { planned: 0, checked: 0, withDevanagari: 0 };
        s = withResult(s, 'बिजली बिल');
        s = withResult(s, 'electricity bill');
        s = withResult(s, null);
        expect(s).toEqual({ planned: 3, checked: 2, withDevanagari: 1 });
    });
});

describe('nextPlan / recordResult', () => {
    beforeEach(async () => {
        __resetScriptPlanner();
        await AsyncStorage.clear();
    });

    it('learns from the photos it reads, and saves every few photos', async () => {
        await expect(nextPlan()).resolves.toEqual(BOTH);
        for (let i = 0; i < LEARN_PHOTOS; i++) await recordResult('only english words');
        // Planned 100: a check photo; the next one is read with Latin first.
        await recordResult(null);
        await expect(nextPlan()).resolves.toEqual(LATIN_FIRST);
        const saved = JSON.parse((await AsyncStorage.getItem('ocr_script_stats')) ?? '{}');
        expect(saved.checked).toBe(LEARN_PHOTOS);

        // A fresh start reads the saved counts (saved at 100 planned: a check photo).
        __resetScriptPlanner();
        await expect(nextPlan()).resolves.toEqual(planFor(saved));
        await expect(nextPlan()).resolves.toEqual(BOTH);
    });
});
