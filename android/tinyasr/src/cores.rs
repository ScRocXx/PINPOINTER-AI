//! Which of the phone's processor cores to work on. A cheap phone has a few fast cores and a few slow ones. TinyASR
//! splits its work into equal steps and waits for the slowest thread, so one slow core holds all of them back: its
//! authors advise keeping it on the fast ones.

use std::mem::{size_of, zeroed};

use libc::{CPU_SET, CPU_SETSIZE, cpu_set_t, sched_getaffinity, sched_setaffinity};

/// More threads than this don't help a model this small, and the screen needs a core too.
const MAX_THREADS: usize = 4;
/// Threads when the phone doesn't say which cores are fast (as many as Whisper had).
const DEFAULT_THREADS: usize = 2;

/// The fast cores: those within a tenth of the fastest one. Empty when the phone doesn't say.
pub fn fast() -> Vec<usize> {
    // how much work a core does in a second; older kernels only know its top clock
    ["cpu_capacity", "cpufreq/cpuinfo_max_freq"].iter().map(|file| close_to_best(&speeds(file))).find(|cores| !cores.is_empty()).unwrap_or_default()
}

/// How many threads to work with on these cores.
pub fn threads(fast: &[usize]) -> usize {
    if fast.is_empty() { DEFAULT_THREADS } else { fast.len().min(MAX_THREADS) }
}

/// What `file` says about each core (0: nothing).
fn speeds(file: &str) -> Vec<u64> {
    (0..CPU_SETSIZE as usize)
        .map(|core| format!("/sys/devices/system/cpu/cpu{core}"))
        .take_while(|core| std::path::Path::new(core).exists())
        .map(|core| std::fs::read_to_string(format!("{core}/{file}")).ok().and_then(|s| s.trim().parse().ok()).unwrap_or(0))
        .collect()
}

fn close_to_best(speeds: &[u64]) -> Vec<usize> {
    let best = speeds.iter().copied().max().unwrap_or(0);
    (0..speeds.len()).filter(|&core| best > 0 && speeds[core] * 10 >= best * 9).collect()
}

/// Keeps the calling thread, and the threads it starts, on some cores until dropped.
pub struct Pinned(cpu_set_t);

impl Pinned {
    /// None when Android doesn't allow it (the app is in the background and only gets the slow cores, say): the work
    /// then runs wherever Android puts it.
    pub fn to(cores: &[usize]) -> Option<Pinned> {
        if cores.is_empty() {
            return None;
        }
        // SAFETY: a cpu_set_t is plain bits, and all zeros is the empty set.
        let (mut before, mut wanted): (cpu_set_t, cpu_set_t) = unsafe { (zeroed(), zeroed()) };
        for &core in cores {
            // SAFETY: `speeds` lists cores below CPU_SETSIZE only.
            unsafe { CPU_SET(core, &mut wanted) };
        }
        // SAFETY: 0 is this thread, and both sets live through the calls and have the size given.
        unsafe {
            let size = size_of::<cpu_set_t>();
            (sched_getaffinity(0, size, &mut before) == 0 && sched_setaffinity(0, size, &wanted) == 0).then_some(Pinned(before))
        }
    }
}

impl Drop for Pinned {
    fn drop(&mut self) {
        // SAFETY: as in `to`.
        unsafe { sched_setaffinity(0, size_of::<cpu_set_t>(), &self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_fast_cores() {
        // 2 fast + 6 slow cores (Redmi Note 11T), 4 + 4 (Oppo A15s), 1 + 3 + 4, eight alike
        assert_eq!(close_to_best(&[420, 420, 420, 420, 420, 420, 1024, 1024]), [6, 7]);
        assert_eq!(close_to_best(&[1024, 1024, 1024, 1024, 801, 801, 801, 801]), [0, 1, 2, 3]);
        assert_eq!(close_to_best(&[350, 350, 350, 350, 900, 900, 900, 1024]), [7]);
        assert_eq!(close_to_best(&[1024; 8]).len(), 8);
        // nothing known, no cores
        assert!(close_to_best(&[0, 0]).is_empty());
        assert!(close_to_best(&[]).is_empty());
    }

    #[test]
    fn threads_follow_the_cores() {
        assert_eq!(threads(&[]), 2);
        assert_eq!(threads(&[7]), 1);
        assert_eq!(threads(&[6, 7]), 2);
        assert_eq!(threads(&[0, 1, 2, 3, 4, 5, 6, 7]), 4);
    }

    #[test]
    fn a_pinned_thread_gets_its_cores_back() {
        // SAFETY: as in `Pinned::to`.
        let allowed = || unsafe {
            let mut set: cpu_set_t = zeroed();
            sched_getaffinity(0, size_of::<cpu_set_t>(), &mut set);
            (0..CPU_SETSIZE as usize).filter(|&core| libc::CPU_ISSET(core, &set)).collect::<Vec<_>>()
        };
        let before = allowed();
        let pinned = Pinned::to(&before[..1]);
        assert!(pinned.is_some());
        assert_eq!(allowed(), before[..1]);
        drop(pinned);
        assert_eq!(allowed(), before);
        assert!(Pinned::to(&[]).is_none());
    }
}
