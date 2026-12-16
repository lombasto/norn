// The content-addressed store under <state>/code/graph/ (SPEC code-graph section 6): blobs/v<S>/<grammar>/<aa>/<sha>.json
// (parser facts), trees/v<S>/<tree>.json (one resolved snapshot per root tree), commits.json (the newest
// COMMITS_KEPT), HEAD. Every file is written tmp-then-rename, so a reader never sees half a file and two writers of one key
// write the same bytes; a tree has an O_EXCL lock so two indexers of one tree resolve it once (a stale one, of a killed indexer, is taken over).
use crate::limits::{COMMITS_KEPT, LOCK_STALE_S, LOCK_WAIT_MS, STORE_SCHEMA};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub struct Store {
    root: PathBuf,
}

pub fn now_s() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub fn write_atomic(p: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(|e| format!("{}: {e}", d.display()))?;
    }
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos());
    let tmp = p.with_extension(format!("{}.{nanos}.tmp", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    fs::rename(&tmp, p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", p.display())
    })
}

/// make `p` only when it does not exist (O_EXCL), holding this process's id and the time, which a takeover names: Ok(false) when it exists
fn create_new(p: &Path) -> Result<bool, String> {
    match fs::OpenOptions::new().write(true).create_new(true).open(p) {
        Ok(mut f) => {
            let _ = writeln!(f, "pid {} at {}", std::process::id(), now_s());
            Ok(true)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(false),
        Err(e) => Err(format!("{}: {e}", p.display())),
    }
}

/// how many seconds ago `p` was last written, by its own modified time (a 0-byte lock of an older binary has one too); None: gone
fn age_s(p: &Path) -> Option<u64> {
    let m = fs::metadata(p).ok()?.modified().ok()?;
    Some(
        SystemTime::now()
            .duration_since(m)
            .map_or(0, |d| d.as_secs()),
    )
}

/// the lock `p` when it is stale, taken over: Some(what the dead owner wrote, its age). Two waiters may both see it stale, and a
/// plain remove + create_new would let the slower one remove the faster one's fresh lock; so the takeover runs under `take`, an
/// O_EXCL guard: only its maker re-checks the age, removes and creates, and the loser keeps waiting. A lock that is not stale is
/// never removed. The guard lives microseconds; one left by a process killed inside that window is stale by the same bound.
fn take_stale(p: &Path, take: &Path) -> Result<Option<String>, String> {
    if age_s(p).is_none_or(|a| a < LOCK_STALE_S) {
        return Ok(None);
    }
    if !create_new(take)? {
        if age_s(take).is_some_and(|a| a >= LOCK_STALE_S) {
            let _ = fs::remove_file(take);
        }
        return Ok(None);
    }
    let won = match age_s(p) {
        Some(a) if a >= LOCK_STALE_S => {
            let was = fs::read_to_string(p).unwrap_or_default();
            let was = if was.trim().is_empty() {
                "empty".into()
            } else {
                was.trim().to_string()
            };
            fs::remove_file(p)
                .map_err(|e| format!("{}: {e}", p.display()))
                .and_then(|_| create_new(p))
                .map(|made| made.then(|| format!("{was}, {a} s old")))
        }
        _ => Ok(None),
    };
    let _ = fs::remove_file(take);
    won
}

/// the tree lock; dropping it removes the lock file
pub struct Lock(PathBuf);
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

impl Store {
    pub fn new(state: &Path) -> Store {
        Store {
            root: state.join("code").join("graph"),
        }
    }
    pub fn facts_path(&self, source: &str, sha: &str) -> PathBuf {
        let lang = crate::lang::lang_of(source).expect("a source file has a language");
        let (grammar, _) = lang.grammar(crate::paths::ext(source));
        self.root
            .join("blobs")
            .join(format!("v{STORE_SCHEMA}"))
            .join(grammar)
            .join(&sha[..2])
            .join(format!("{sha}.json"))
    }
    pub fn tree_path(&self, tree: &str) -> PathBuf {
        self.root
            .join("trees")
            .join(format!("v{STORE_SCHEMA}"))
            .join(format!("{tree}.json"))
    }
    pub fn read(p: &Path) -> Option<Value> {
        serde_json::from_slice(&fs::read(p).ok()?).ok()
    }
    pub fn write(p: &Path, v: &Value) -> Result<(), String> {
        write_atomic(p, &serde_json::to_vec(v).map_err(|e| e.to_string())?)
    }

    /// take the tree's lock; when another process holds it, wait up to LOCK_WAIT_MS for it to go (then None: read its snapshot).
    /// A lock older than LOCK_STALE_S is taken over: its owner was killed before Drop, and waiting on it would never end.
    pub fn lock(&self, tree: &str) -> Result<Option<Lock>, String> {
        let dir = self.root.join("trees").join(format!("v{STORE_SCHEMA}"));
        let p = dir.join(format!("{tree}.lock"));
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let t0 = Instant::now();
        loop {
            match create_new(&p) {
                Ok(true) => return Ok(Some(Lock(p))),
                Ok(false) => {
                    if let Some(old) = take_stale(&p, &dir.join(format!("{tree}.lock.take")))? {
                        eprintln!("norn-code: tree {tree}: took over a stale lock ({old})");
                        return Ok(Some(Lock(p)));
                    }
                    if t0.elapsed() > Duration::from_millis(LOCK_WAIT_MS) {
                        return Ok(None);
                    }
                    std::thread::sleep(Duration::from_millis(50));
                }
                Err(e) => return Err(e),
            }
        }
    }

    /// commits.json gets this commit first (an older entry of it goes), cut to COMMITS_KEPT; HEAD when `head`
    pub fn record(&self, commit: &str, entry: Value, head: bool) -> Result<(), String> {
        let p = self.root.join("commits.json");
        let mut list: Vec<Value> = Store::read(&p)
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default();
        list.retain(|e| e["commit"] != json!(commit));
        let mut e = entry;
        e["commit"] = json!(commit);
        list.insert(0, e);
        list.truncate(COMMITS_KEPT);
        Store::write(&p, &Value::Array(list))?;
        if head {
            write_atomic(&self.root.join("HEAD"), format!("{commit}\n").as_bytes())?;
        }
        Ok(())
    }
}
