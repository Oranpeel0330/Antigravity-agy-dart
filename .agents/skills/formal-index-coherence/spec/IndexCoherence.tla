--------------------------- MODULE IndexCoherence ---------------------------
(***************************************************************************)
(* Coherence contract for agy-dart's cached / indexed read paths.          *)
(*                                                                         *)
(* Part 1 (workspace index) covers fast/mcp-server.mjs: runBatchSearch,    *)
(* runReadSlices, runApplyEdits -> invalidateFileCaches, and the planned   *)
(* persistent trigram/directory index fed by fs.watch.                     *)
(* Part 2 (SQLite mirror) covers the planned in-process mirror of          *)
(* context/lib/store/fts.js guarded by PRAGMA data_version.                *)
(*                                                                         *)
(* Every file is abstracted to a content version number and a stat         *)
(* signature (size, mtimeNs, ino). Create, edit and delete are all "the    *)
(* content version went up".                                               *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS
    Files,            \* workspace paths
    NoFile,           \* "no apply_edits call in flight"
    MaxWrites,        \* bound: total disk writes
    MaxOverflows,     \* bound: watcher overflow/error notifications
    MaxDbCommits,     \* bound: SQLite commits (own + external)
    ReindexBudget,    \* more stale paths than this => full epoch rebuild
    \* Guards of the design. All TRUE in IndexCoherence.cfg; flip exactly
    \* one to FALSE to get the broken variant that guard protects against.
    StatSweep,            \* barrier stats every indexed path, not only dirty ones
    SyncInvalidate,       \* runApplyEdits marks its paths dirty before returning
    GenGuard,             \* reindex clears dirty marks only if gen did not move
    OverflowRebuild,      \* overflow flag forces a full epoch rebuild
    CheckDataVersion,     \* mirror read compares PRAGMA data_version first
    DvBeforeContent,      \* refresh reads data_version before the rows
    OwnWriteInvalidate    \* own-connection commit invalidates the mirror

VARIABLES
    \* --- disk and OS watcher --------------------------------------------
    ver,          \* [Files -> Nat] content version on disk
    sig,          \* [Files -> Nat] stat signature on disk
    writes,       \* writes so far (also the source of fresh signatures)
    pending,      \* fs.watch events queued by the OS, not yet delivered;
                  \* a set, so repeated writes to one path coalesce
    overflow,     \* the watcher reported overflow/error; it is dead until re-armed
    overflows,
    \* --- the index (in-process) ------------------------------------------
    idxVer,       \* [Files -> Nat] content version held by the index
    idxSig,       \* [Files -> Nat] stat signature recorded when indexed
    dirty,        \* dirty path set
    gen,          \* generation counter, bumped by every invalidation
    epoch,        \* number of full rebuilds
    aeFile,       \* path runApplyEdits has written but not yet invalidated
    \* --- one query (runBatchSearch / runReadSlices) ----------------------
    qPhase,       \* "idle" | "commit" | "done"
    qGen,         \* gen captured when the sync barrier read the disk
    qSet,         \* paths the barrier re-reads
    snap,         \* what the barrier read: [Files -> <<ver, sig>>]
    qRebuilt,     \* the barrier chose a full epoch rebuild
    served,       \* [Files -> Nat] versions the completed query returned
    \* --- ghosts (exist only to state the properties) ---------------------
    owed,         \* newest version of each path the engine can know about:
                  \* stat-visible, delivered by the watcher, written by
                  \* runApplyEdits, or covered by an overflow
    need,         \* owed, captured when the barrier ran
    unresolved,   \* an overflow happened and no later rebuild finished
    qOvf,         \* unresolved, captured when the barrier ran
    \* --- SQLite mirror ----------------------------------------------------
    dbVer,        \* committed content version of the database
    dataVersion,  \* PRAGMA data_version as our connection sees it
    commits,
    mirrorVer,    \* content version held by the in-process mirror
    mirrorDv,     \* data_version recorded at the last refresh
    mirrorValid,  \* FALSE after an own-connection commit
    dbPhase,      \* "idle" | "checked" | "done"
    capDv, capVer,\* values captured by the first step of a mirror read
    dbServed,     \* version the completed read returned
    dbNeed        \* dbVer when the read checked data_version (ghost)

fileVars == <<ver, sig, writes, pending, overflow, overflows, idxVer, idxSig,
              dirty, gen, epoch, aeFile, qPhase, qGen, qSet, snap, qRebuilt,
              served, owed, need, unresolved, qOvf>>
dbVars   == <<dbVer, dataVersion, commits, mirrorVer, mirrorDv, mirrorValid,
              dbPhase, capDv, capVer, dbServed, dbNeed>>
vars     == <<fileVars, dbVars>>

Zero    == [f \in Files |-> 0]
NoSnap  == [f \in Files |-> <<0, 0>>]

Init ==
    /\ ver = Zero /\ sig = Zero /\ writes = 0
    /\ pending = {} /\ overflow = FALSE /\ overflows = 0
    /\ idxVer = Zero /\ idxSig = Zero /\ dirty = {} /\ gen = 0 /\ epoch = 0
    /\ aeFile = NoFile
    /\ qPhase = "idle" /\ qGen = 0 /\ qSet = {} /\ snap = NoSnap
    /\ qRebuilt = FALSE /\ served = Zero
    /\ owed = Zero /\ need = Zero /\ unresolved = FALSE /\ qOvf = FALSE
    /\ dbVer = 0 /\ dataVersion = 0 /\ commits = 0
    /\ mirrorVer = 0 /\ mirrorDv = 0 /\ mirrorValid = TRUE
    /\ dbPhase = "idle" /\ capDv = 0 /\ capVer = 0 /\ dbServed = 0 /\ dbNeed = 0

-----------------------------------------------------------------------------
(* Part 1: disk, watcher, index, query                                     *)

\* One write to f. stealth = same-length edit inside one mtime tick: the
\* content changes and the stat signature does not.
\* A dead watcher (overflow) produces no event; the forced rebuild covers it.
DiskWrite(f, stealth) ==
    /\ writes < MaxWrites
    /\ writes' = writes + 1
    /\ ver' = [ver EXCEPT ![f] = @ + 1]
    /\ sig' = IF stealth THEN sig ELSE [sig EXCEPT ![f] = writes + 1]
    /\ pending' = IF overflow THEN pending ELSE pending \cup {f}
    /\ owed' = IF (~stealth) \/ overflow
                 THEN [owed EXCEPT ![f] = ver[f] + 1]
                 ELSE owed

\* Another process (editor, git checkout, formatter) writes f.
ExternalWrite(f) ==
    /\ \E stealth \in BOOLEAN : DiskWrite(f, stealth)
    /\ UNCHANGED <<overflow, overflows, idxVer, idxSig, dirty, gen, epoch,
                   aeFile, qPhase, qGen, qSet, snap, qRebuilt, served, need,
                   unresolved, qOvf>>
    /\ UNCHANGED dbVars

\* runApplyEdits, step 1: commitPlannedWrites puts the new content on disk.
ApplyEditsWrite(f) ==
    /\ aeFile = NoFile
    /\ \E stealth \in BOOLEAN : DiskWrite(f, stealth)
    /\ aeFile' = f
    /\ UNCHANGED <<overflow, overflows, idxVer, idxSig, dirty, gen, epoch,
                   qPhase, qGen, qSet, snap, qRebuilt, served, need,
                   unresolved, qOvf>>
    /\ UNCHANGED dbVars

\* runApplyEdits, step 2: invalidateFileCaches, then the call returns.
\* From here on every query owes the caller the edited content.
ApplyEditsInvalidate ==
    /\ aeFile # NoFile
    /\ dirty' = IF SyncInvalidate THEN dirty \cup {aeFile} ELSE dirty
    /\ gen' = IF SyncInvalidate THEN gen + 1 ELSE gen
    /\ owed' = [owed EXCEPT ![aeFile] = ver[aeFile]]
    /\ aeFile' = NoFile
    /\ UNCHANGED <<ver, sig, writes, pending, overflow, overflows, idxVer,
                   idxSig, epoch, qPhase, qGen, qSet, snap, qRebuilt, served,
                   need, unresolved, qOvf>>
    /\ UNCHANGED dbVars

\* The fs.watch callback for f finally runs (any delay is allowed).
WatcherDeliver(f) ==
    /\ f \in pending
    /\ pending' = pending \ {f}
    /\ dirty' = dirty \cup {f}
    /\ gen' = gen + 1
    /\ owed' = [owed EXCEPT ![f] = ver[f]]
    /\ UNCHANGED <<ver, sig, writes, overflow, overflows, idxVer, idxSig,
                   epoch, aeFile, qPhase, qGen, qSet, snap, qRebuilt, served,
                   need, unresolved, qOvf>>
    /\ UNCHANGED dbVars

\* The watcher's overflow/error callback runs: queued events are lost and
\* the watcher stays dead until a rebuild re-arms it.
WatcherOverflow ==
    /\ ~overflow
    /\ overflows < MaxOverflows
    /\ overflows' = overflows + 1
    /\ overflow' = TRUE
    /\ pending' = {}
    /\ gen' = gen + 1
    /\ owed' = ver
    /\ unresolved' = TRUE
    /\ UNCHANGED <<ver, sig, writes, idxVer, idxSig, dirty, epoch, aeFile,
                   qPhase, qGen, qSet, snap, qRebuilt, served, need, qOvf>>
    /\ UNCHANGED dbVars

\* Sync barrier, step 1: decide what to re-read and read it from disk.
\* A rebuild re-arms the watcher before it scans.
BarrierRead ==
    /\ qPhase \in {"idle", "done"}
    /\ LET mismatch == {f \in Files : idxSig[f] # sig[f]}
           stale    == IF StatSweep THEN mismatch \cup dirty ELSE dirty
           rebuild  == (OverflowRebuild /\ overflow)
                          \/ Cardinality(stale) > ReindexBudget
           reread   == IF rebuild THEN Files ELSE stale
       IN  /\ qSet' = reread
           /\ qRebuilt' = rebuild
           /\ snap' = [f \in Files |->
                          IF f \in reread THEN <<ver[f], sig[f]>> ELSE <<0, 0>>]
           /\ overflow' = IF rebuild THEN FALSE ELSE overflow
           /\ pending' = IF rebuild THEN {} ELSE pending
           /\ epoch' = IF rebuild THEN epoch + 1 ELSE epoch
    /\ qGen' = gen
    /\ need' = owed
    /\ qOvf' = unresolved
    /\ qPhase' = "commit"
    /\ UNCHANGED <<ver, sig, writes, overflows, idxVer, idxSig, dirty, gen,
                   aeFile, served, owed, unresolved>>
    /\ UNCHANGED dbVars

\* Sync barrier, step 2: store what was read, then answer from the index.
\* Dirty marks are cleared only when no invalidation arrived since step 1.
BarrierCommitAndServe ==
    /\ qPhase = "commit"
    /\ idxVer' = [f \in Files |-> IF f \in qSet THEN snap[f][1] ELSE idxVer[f]]
    /\ idxSig' = [f \in Files |-> IF f \in qSet THEN snap[f][2] ELSE idxSig[f]]
    /\ dirty' = IF (~GenGuard) \/ gen = qGen THEN dirty \ qSet ELSE dirty
    /\ unresolved' = IF qRebuilt /\ ~overflow THEN FALSE ELSE unresolved
    /\ served' = idxVer'
    /\ snap' = NoSnap
    /\ qPhase' = "done"
    /\ UNCHANGED <<ver, sig, writes, pending, overflow, overflows, gen, epoch,
                   aeFile, qGen, qSet, qRebuilt, owed, need, qOvf>>
    /\ UNCHANGED dbVars

FileNext ==
    \/ \E f \in Files : ExternalWrite(f)
    \/ \E f \in Files : ApplyEditsWrite(f)
    \/ \E f \in Files : WatcherDeliver(f)
    \/ ApplyEditsInvalidate
    \/ WatcherOverflow
    \/ BarrierRead
    \/ BarrierCommitAndServe

-----------------------------------------------------------------------------
(* Part 2: SQLite mirror guarded by PRAGMA data_version                    *)

\* Another process commits. SQLite advances data_version for our connection.
ExternalCommit ==
    /\ commits < MaxDbCommits
    /\ commits' = commits + 1
    /\ dbVer' = dbVer + 1
    /\ dataVersion' = dataVersion + 1
    /\ UNCHANGED <<mirrorVer, mirrorDv, mirrorValid, dbPhase, capDv, capVer,
                   dbServed, dbNeed>>
    /\ UNCHANGED fileVars

\* Our own connection commits. SQLite does NOT advance data_version for the
\* connection that wrote, so the write path must invalidate the mirror itself.
\* node:sqlite DatabaseSync is synchronous: this cannot split a mirror read.
OwnCommit ==
    /\ dbPhase # "checked"
    /\ commits < MaxDbCommits
    /\ commits' = commits + 1
    /\ dbVer' = dbVer + 1
    /\ mirrorValid' = IF OwnWriteInvalidate THEN FALSE ELSE mirrorValid
    /\ UNCHANGED <<dataVersion, mirrorVer, mirrorDv, dbPhase, capDv, capVer,
                   dbServed, dbNeed>>
    /\ UNCHANGED fileVars

\* Mirror read, step 1: read PRAGMA data_version.
MirrorCheck ==
    /\ dbPhase \in {"idle", "done"}
    /\ capDv' = dataVersion
    /\ capVer' = dbVer
    /\ dbNeed' = dbVer
    /\ dbPhase' = "checked"
    /\ UNCHANGED <<dbVer, dataVersion, commits, mirrorVer, mirrorDv,
                   mirrorValid, dbServed>>
    /\ UNCHANGED fileVars

\* Mirror read, step 2: refresh from the database if needed, then answer.
\* The safe order records the data_version read BEFORE the rows.
MirrorRefreshAndServe ==
    /\ dbPhase = "checked"
    /\ LET refresh == (~mirrorValid) \/ (CheckDataVersion /\ capDv # mirrorDv)
       IN  /\ mirrorVer' = IF refresh
                             THEN (IF DvBeforeContent THEN dbVer ELSE capVer)
                             ELSE mirrorVer
           /\ mirrorDv' = IF refresh
                            THEN (IF DvBeforeContent THEN capDv ELSE dataVersion)
                            ELSE mirrorDv
    /\ mirrorValid' = TRUE
    /\ dbServed' = mirrorVer'
    /\ dbPhase' = "done"
    /\ UNCHANGED <<dbVer, dataVersion, commits, capDv, capVer, dbNeed>>
    /\ UNCHANGED fileVars

DbNext ==
    \/ ExternalCommit
    \/ OwnCommit
    \/ MirrorCheck
    \/ MirrorRefreshAndServe

-----------------------------------------------------------------------------
Next == FileNext \/ DbNext

Spec == Init /\ [][Next]_vars

\* The two parts share no variable, so a property of one part may be checked
\* on that part alone; IndexCoherenceDeep.cfg does that with larger bounds.
FileSpec == Init /\ [][FileNext]_vars
DbSpec   == Init /\ [][DbNext]_vars

Symm == Permutations(Files)

-----------------------------------------------------------------------------
(* Properties                                                              *)

\* A completed query never returns a path at a version older than the one
\* the engine could know about when its sync barrier ran.
NoStaleReadAfterBarrier ==
    qPhase = "done" => \A f \in Files : served[f] >= need[f]

\* A query whose barrier ran under an unresolved overflow answered from a
\* full epoch rebuild, never from entries cached before it.
OverflowForcesRebuild ==
    (qPhase = "done" /\ qOvf) => qRebuilt

\* A completed mirror read returns at least what was committed (by anyone)
\* when it checked data_version.
CrossProcessDataVersionCoherence ==
    dbPhase = "done" => dbServed >= dbNeed

=============================================================================
