/**
 * Synthetic review histories for the FSRS personalization tests (SEKEL-170):
 * a learner whose memory follows FSRS-6 with known "true" parameters,
 * scheduled the way the app does it (default parameters, 90% target), with
 * pass/fail drawn from the true model. An optimizer that works should
 * describe this learner better than the defaults do.
 */
import { FSRSAlgorithm, default_w, generatorParameters } from 'ts-fsrs';
import type { TrainingReviewRow } from '../../lib/fsrsPersonalization';

const DAY = 86_400_000;
const GRADE_NAME = ['', 'again', 'hard', 'good', 'easy'];

/** A learner who forgets faster and finds cards harder than the defaults assume. */
export function trueWeights(): number[] {
    const w = [...default_w];
    w[0] *= 0.35; w[1] *= 0.35; w[2] *= 0.4; w[3] *= 0.5; // weaker first impressions
    w[8] *= 0.7;                                          // slower stability growth
    w[20] = 0.35;                                         // steeper forgetting curve
    return w;
}

function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export interface SimOptions {
    cards: number;
    reviewsPerCard: number;
    seed?: number;
    /** History ends by this time (default now). */
    end?: number;
    w?: number[];
    cardPrefix?: string;
}

export function simulateReviewRows(opts: SimOptions): TrainingReviewRow[] {
    const draw = rng(opts.seed ?? 7);
    const truth = new FSRSAlgorithm(generatorParameters({ w: opts.w ?? trueWeights(), enable_short_term: true }));
    const sched = new FSRSAlgorithm(generatorParameters({ w: [...default_w], enable_short_term: true }));
    const end = opts.end ?? Date.now();
    const rows: TrainingReviewRow[] = [];
    for (let c = 0; c < opts.cards; c++) {
        const cardId = `${opts.cardPrefix ?? 'sim'}-${String(c).padStart(4, '0')}`;
        // Start somewhere in the past year, at noon UTC so day counts are exact.
        const startDay = Math.floor(end / DAY) - 365 + Math.floor(draw() * 120);
        let day = startDay;
        let tS: { stability: number; difficulty: number } | null = null;
        let sS: { stability: number; difficulty: number } | null = null;
        let elapsed = 0;
        for (let k = 0; k < opts.reviewsPerCard; k++) {
            let grade: number;
            if (!tS) {
                grade = draw() < 0.25 ? 1 : draw() < 0.1 ? 2 : draw() < 0.9 ? 3 : 4;
            } else {
                const p = truth.forgetting_curve(elapsed, tS.stability);
                grade = draw() < p ? (draw() < 0.1 ? 2 : draw() < 0.9 ? 3 : 4) : 1;
            }
            const time = day * DAY + 12 * 3_600_000 + k * 60_000;
            if (time > end) break;
            rows.push({
                card_id: cardId,
                rating: GRADE_NAME[grade],
                review_time: new Date(time).toISOString(),
                state_before: k === 0 ? 'new' : 'review',
                review_type: null,
            });
            tS = truth.next_state(tS, elapsed, grade);
            sS = sched.next_state(sS, elapsed, grade);
            // The app schedules with the defaults: interval ≈ stability at 90%.
            const ivl = grade === 1 ? 1 : Math.max(1, Math.round(sS.stability * (0.9 + draw() * 0.2)));
            elapsed = ivl;
            day += ivl;
        }
    }
    return rows;
}
