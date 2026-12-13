------------------------- MODULE CompactionRecovery -------------------------
(***************************************************************************)
(* State-machine safety contract for agy-dart's compaction lifecycle,      *)
(* post-compact anchor deduplication, read-cache invalidation, and         *)
(* ctx_resume recovery path.                                               *)
(*                                                                         *)
(* Covered Go code (sync commit a5323ea):                                  *)
(*   - internal/hooks/pre_invocation.go (Gate, Fast, Slow, isTurn0,        *)
(*     KeyCompactInvalidated, KeyCompactAnchorInjected, ClearSessionReads, *)
(*     Sealed transaction, Anchor vs NoOp vs UIAlert)                      *)
(*   - internal/hooks/runner.go (runHandler, UpdateOnce + emitOnce order)  *)
(*   - internal/transcript/tail.go (ReadTail 256 KiB window)               *)
(*   - internal/transcript/usage.go (ExtractCompactionSignal,              *)
(*     buildCompactionSignal, episodeKey)                                  *)
(*   - internal/store/reads.go (ClearSessionReads, InvalidateReads,        *)
(*     RecordRead, FindDuplicateRead)                                      *)
(*   - internal/contexttools/resume_stats.go (callResume)                  *)
(*   - internal/hooks/pre_tool_use.go (checkReadDedup, recordAllowedRead)  *)
(***************************************************************************)
EXTENDS Integers, FiniteSets, TLC

CONSTANTS
    Procs,                  \* concurrent PreInvocation hook processes, e.g. {p1, p2}
    MaxCompactions,         \* bound: total logical compaction events
    MaxRewinds,             \* bound: transcript rewinds back to an earlier compaction
    MaxTailShifts,          \* bound: hot-turn appends shifting the 256 KiB tail window
    \* Guards of the design. All TRUE in CompactionRecovery.cfg; flip one to FALSE
    \* to verify TLC catches the violation that guard prevents.
    Turn0Gate,              \* pre_invocation.go:181-182: inject Anchor only on Turn 0
    SealedAnchorDedup,      \* pre_invocation.go:188-197: check+write anchor key in BEGIN IMMEDIATE
    CommitBeforeEmit,       \* runner.go:194-199: COMMIT anchor mark before writing stdout
    InvalidateOnCompact,    \* pre_invocation.go:177: ClearSessionReads on new compaction
    GateRespectsReadDedup,  \* pre_invocation.go:26-41: Gate does not skip ClearSessionReads when ReadDedup=TRUE
    AtomicInvalidateAndMark,\* pre_invocation.go:175-179: check+ClearSessionReads+SetMeta in one tx
    TailSeekGuard,          \* transcript/tail.go:147: Seek to tail offset before io.ReadFull
    StableEpisodeKey,       \* pre_invocation.go:174 + usage.go:437: episodeKey unaffected by tail-window slice idx
    MonotonicEpisodeHistory,\* pre_invocation.go:175,189: remember seen episodes across rewinds
    ResumeClearsSessionReads\* contexttools/resume_stats.go:61,63: ctx_resume calls ClearSessionReads (not InvalidateReads(nil))

VARIABLES
    \* --- transcript & conversation state ---------------------------------
    compactions,        \* count of logical compaction events so far (0..MaxCompactions)
    txLatestEp,         \* latest logical compaction episode in active transcript (0 = none)
    txHasPrevEp,        \* TRUE if an earlier episode (txPrevEp) exists below txLatestEp for rewind
    txPrevEp,           \* earlier logical episode reachable by rewind (0 = none)
    overTail,           \* transcript size > 256 KiB (ReadTail window limit)
    epAfterTail,        \* TRUE if txLatestEp was appended after overTail became TRUE
    tailShift,          \* number of hot-turn window shifts since txLatestEp (0..MaxTailShifts)
    rewinds,            \* rewinds performed so far (0..MaxRewinds)
    guardOnlyCfg,       \* TRUE when only ReadDedup is enabled (isGuardOnlyConfig + IdleWakeupGuard=off)
    \* --- SQLite store state ----------------------------------------------
    \* readCacheEp: -1 = empty/cleared; 0 = pre-compact read; k > 0 = read recorded in episode k
    readCacheEp,
    invMeta,            \* scalar KeyCompactInvalidated (<<ep, shift>> or <<0, 0>>)
    invSeen,            \* set of logical episodes already invalidated (used when MonotonicEpisodeHistory)
    anchorMeta,         \* scalar KeyCompactAnchorInjected (<<ep, shift>> or <<0, 0>>)
    anchorSeen,         \* set of logical episodes already anchored (used when MonotonicEpisodeHistory)
    \* --- PreInvocation process state (per process p \in Procs) -----------
    pc,                 \* [Procs -> {"idle","checked_inv","built_anchor","emitted_uncommitted"}]
    pTurn0,             \* [Procs -> BOOLEAN] whether call has invocationNum == 0
    pObsEp,             \* [Procs -> 0..MaxCompactions] logical episode observed by ReadTail
    pObsKey,            \* [Procs -> <<ep, shift>>] episodeKey computed by pre_invocation.go:174
    pIsHotShift,        \* [Procs -> BOOLEAN] observed key drifted on a hot turn (no new compaction)
    pIsRewind,          \* [Procs -> BOOLEAN] observed episode is an earlier episode exposed by rewind
    \* --- lifecycle & ghost variables for invariants ----------------------
    preInvCompletedFor, \* set of logical episodes for which at least one PreInvocation completed
    resumedPending,     \* TRUE after ctx_resume succeeded until a fresh post-resume read is recorded
    anchorCount,        \* [1..MaxCompactions -> Nat] total Anchors emitted to stdout per logical episode
    midTurnAnchor,      \* ghost: TRUE if an Anchor was emitted on invocationNum > 0
    hotTurnAnchor,      \* ghost: TRUE if an Anchor was emitted solely due to tail-window key drift
    rewindReplay,       \* ghost: TRUE if an Anchor was re-emitted for an earlier episode after rewind
    staleCompactDedup,  \* ghost: TRUE if post-compact read_file hit stale pre-compact file_reads
    wipedPostCompactRead,\* ghost: TRUE if a delayed ClearSessionReads wiped a fresh post-compact read
    staleResumeDedup    \* ghost: TRUE if post-ctx_resume read_file hit stale pre-resume file_reads

vars == <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail, epAfterTail,
          tailShift, rewinds, guardOnlyCfg, readCacheEp, invMeta, invSeen,
          anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
          pIsRewind, preInvCompletedFor, resumedPending, anchorCount,
          midTurnAnchor, hotTurnAnchor, rewindReplay, staleCompactDedup,
          wipedPostCompactRead, staleResumeDedup>>

NoKey == <<0, 0>>
EpDomain == 1..MaxCompactions

Init ==
    /\ compactions = 0
    /\ txLatestEp = 0
    /\ txHasPrevEp = FALSE
    /\ txPrevEp = 0
    /\ overTail = FALSE
    /\ epAfterTail = FALSE
    /\ tailShift = 0
    /\ rewinds = 0
    /\ guardOnlyCfg \in BOOLEAN
    /\ readCacheEp = -1
    /\ invMeta = NoKey
    /\ invSeen = {}
    /\ anchorMeta = NoKey
    /\ anchorSeen = {}
    /\ pc = [p \in Procs |-> "idle"]
    /\ pTurn0 = [p \in Procs |-> TRUE]
    /\ pObsEp = [p \in Procs |-> 0]
    /\ pObsKey = [p \in Procs |-> NoKey]
    /\ pIsHotShift = [p \in Procs |-> FALSE]
    /\ pIsRewind = [p \in Procs |-> FALSE]
    /\ preInvCompletedFor = {}
    /\ resumedPending = FALSE
    /\ anchorCount = [e \in EpDomain |-> 0]
    /\ midTurnAnchor = FALSE
    /\ hotTurnAnchor = FALSE
    /\ rewindReplay = FALSE
    /\ staleCompactDedup = FALSE
    /\ wipedPostCompactRead = FALSE
    /\ staleResumeDedup = FALSE

\* Helper: what logical episode ReadTail + ExtractCompactionSignal sees.
\* Without TailSeekGuard (tail.go:147), once overTail=TRUE, ReadTail reads
\* bytes [0..256 KiB] (the head), missing any compaction appended after overTail.
ObservedEp ==
    IF txLatestEp = 0 THEN 0
    ELSE IF (~TailSeekGuard) /\ overTail /\ epAfterTail THEN
        IF txHasPrevEp THEN txPrevEp ELSE 0
    ELSE txLatestEp

\* Helper: episodeKey computed by pre_invocation.go:174.
\* Without StableEpisodeKey, tailShift > 0 mutates the slice index component
\* of episodeKey for the exact same logical compaction episode.
ComputedKey(ep) ==
    IF ep = 0 THEN NoKey
    ELSE IF StableEpisodeKey THEN <<ep, 0>>
    ELSE <<ep, tailShift>>

AlreadyInvalidated(key) ==
    IF MonotonicEpisodeHistory THEN key \in invSeen
    ELSE invMeta = key

AlreadyAnchored(ep, key) ==
    IF MonotonicEpisodeHistory THEN
        (key \in anchorSeen) \/ (\E k \in anchorSeen : k[1] > ep)
    ELSE anchorMeta = key

-----------------------------------------------------------------------------
(* Environment & transcript transitions                                    *)

\* Transcript grows past ReadTail's 256 KiB window.
GrowPastTailWindow ==
    /\ ~overTail
    /\ overTail' = TRUE
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, epAfterTail,
                   tailShift, rewinds, guardOnlyCfg, readCacheEp, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, resumedPending, anchorCount,
                   midTurnAnchor, hotTurnAnchor, rewindReplay, staleCompactDedup,
                   wipedPostCompactRead, staleResumeDedup>>

\* A hot non-compacted turn appends lines after overTail, shifting the 256 KiB
\* tail window without adding a new compaction.
HotTurnTailShift ==
    /\ overTail
    /\ txLatestEp > 0
    /\ ~epAfterTail \/ TailSeekGuard
    /\ txLatestEp \in preInvCompletedFor
    /\ tailShift < MaxTailShifts
    /\ tailShift' = tailShift + 1
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, rewinds, guardOnlyCfg, readCacheEp, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, resumedPending, anchorCount,
                   midTurnAnchor, hotTurnAnchor, rewindReplay, staleCompactDedup,
                   wipedPostCompactRead, staleResumeDedup>>

\* A genuine compaction event occurs and is appended to the transcript.
Compact ==
    /\ compactions < MaxCompactions
    /\ LET nextEp == compactions + 1
       IN  /\ compactions' = nextEp
           /\ txHasPrevEp' = (txLatestEp > 0)
           /\ txPrevEp' = txLatestEp
           /\ txLatestEp' = nextEp
           /\ epAfterTail' = overTail
           /\ tailShift' = 0
    /\ UNCHANGED <<overTail, rewinds, guardOnlyCfg, readCacheEp, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, resumedPending, anchorCount,
                   midTurnAnchor, hotTurnAnchor, rewindReplay, staleCompactDedup,
                   wipedPostCompactRead, staleResumeDedup>>

\* User rewinds the transcript from txLatestEp back to an earlier episode txPrevEp
\* that already completed compaction recovery.
RewindToPrevEpisode ==
    /\ rewinds < MaxRewinds
    /\ txHasPrevEp
    /\ txPrevEp > 0
    /\ txLatestEp \in preInvCompletedFor
    /\ txPrevEp \in preInvCompletedFor
    /\ rewinds' = rewinds + 1
    /\ txLatestEp' = txPrevEp
    /\ txHasPrevEp' = FALSE
    /\ txPrevEp' = 0
    /\ epAfterTail' = FALSE
    /\ tailShift' = 0
    /\ UNCHANGED <<compactions, overTail, guardOnlyCfg, readCacheEp, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, resumedPending, anchorCount,
                   midTurnAnchor, hotTurnAnchor, rewindReplay, staleCompactDedup,
                   wipedPostCompactRead, staleResumeDedup>>

-----------------------------------------------------------------------------
(* PreToolUse read_file & MCP ctx_resume                                   *)

\* Agent calls read_file (PreToolUse -> checkReadDedup / recordAllowedRead).
\* If a stale pre-compact or pre-resume file_reads row is still present when a
\* compaction recovery or ctx_resume was supposed to have cleared it,
\* checkReadDedup falsely denies the read as a duplicate.
PreToolRead ==
    /\ IF resumedPending /\ readCacheEp # -1 THEN
           /\ staleResumeDedup' = TRUE
           /\ UNCHANGED <<readCacheEp, resumedPending, staleCompactDedup>>
       ELSE IF txLatestEp > 0 /\ txLatestEp \in preInvCompletedFor
               /\ readCacheEp # -1 /\ readCacheEp < txLatestEp THEN
           /\ staleCompactDedup' = TRUE
           /\ UNCHANGED <<readCacheEp, resumedPending, staleResumeDedup>>
       ELSE
           /\ readCacheEp' = txLatestEp
           /\ resumedPending' = FALSE
           /\ UNCHANGED <<staleCompactDedup, staleResumeDedup>>
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, anchorCount, midTurnAnchor,
                   hotTurnAnchor, rewindReplay, wipedPostCompactRead>>

\* Agent calls MCP ctx_resume({}) directly (internal/contexttools/resume_stats.go:60-66).
\* With ResumeClearsSessionReads=TRUE, calls ClearSessionReads (clears readCacheEp).
\* With ResumeClearsSessionReads=FALSE (a5323ea), calls InvalidateReads(sid, nil) which is a no-op.
CtxResume ==
    /\ readCacheEp # -1
    /\ ~resumedPending
    /\ readCacheEp' = IF ResumeClearsSessionReads THEN -1 ELSE readCacheEp
    /\ resumedPending' = TRUE
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, invMeta, invSeen,
                   anchorMeta, anchorSeen, pc, pTurn0, pObsEp, pObsKey, pIsHotShift,
                   pIsRewind, preInvCompletedFor, anchorCount, midTurnAnchor,
                   hotTurnAnchor, rewindReplay, staleCompactDedup,
                   wipedPostCompactRead, staleResumeDedup>>

-----------------------------------------------------------------------------
(* PreInvocation hook (internal/hooks/pre_invocation.go + runner.go)       *)

\* Step 1: PreInvocation starts on Turn 0 or mid-turn.
\* Covers Gate (pre_invocation.go:36-41), ReadTail + ExtractCompactionSignal,
\* and either atomic or split read-cache invalidation.
PreInvStart(p, isTurn0) ==
    /\ pc[p] = "idle"
    /\ txLatestEp > 0
    /\ IF guardOnlyCfg /\ ~GateRespectsReadDedup THEN
           \* pre_invocation.go:37 short-circuits Done(NoOp()) without clearing reads!
           /\ preInvCompletedFor' = preInvCompletedFor \cup {txLatestEp}
           /\ UNCHANGED <<readCacheEp, invMeta, invSeen, pc, pTurn0, pObsEp, pObsKey,
                          pIsHotShift, pIsRewind, anchorMeta, anchorSeen, anchorCount,
                          midTurnAnchor, hotTurnAnchor, rewindReplay, wipedPostCompactRead>>
       ELSE
           LET obsEp  == ObservedEp
               obsKey == ComputedKey(obsEp)
               hotDrf == (obsEp > 0 /\ ~StableEpisodeKey /\ tailShift > 0 /\ anchorCount[obsEp] > 0)
               rewRep == (obsEp > 0 /\ rewinds > 0 /\ anchorCount[obsEp] > 0 /\ ~hotDrf)
               canInj == (~guardOnlyCfg) /\ (IF Turn0Gate THEN isTurn0 ELSE TRUE)
           IN  IF obsEp = 0 THEN
                   \* ReadTail missed the compaction (e.g. TailSeekGuard=FALSE) -> NoOp!
                   /\ preInvCompletedFor' = preInvCompletedFor \cup {txLatestEp}
                   /\ UNCHANGED <<readCacheEp, invMeta, invSeen, pc, pTurn0, pObsEp, pObsKey,
                                  pIsHotShift, pIsRewind, anchorMeta, anchorSeen, anchorCount,
                                  midTurnAnchor, hotTurnAnchor, rewindReplay, wipedPostCompactRead>>
               ELSE IF (~AtomicInvalidateAndMark) /\ ~AlreadyInvalidated(obsKey) THEN
                   \* Non-atomic split: read KeyCompactInvalidated outside tx, yield before ClearSessionReads
                   /\ pc' = [pc EXCEPT ![p] = "checked_inv"]
                   /\ pTurn0' = [pTurn0 EXCEPT ![p] = isTurn0]
                   /\ pObsEp' = [pObsEp EXCEPT ![p] = obsEp]
                   /\ pObsKey' = [pObsKey EXCEPT ![p] = obsKey]
                   /\ pIsHotShift' = [pIsHotShift EXCEPT ![p] = hotDrf]
                   /\ pIsRewind' = [pIsRewind EXCEPT ![p] = rewRep]
                   /\ UNCHANGED <<readCacheEp, invMeta, invSeen, anchorMeta, anchorSeen,
                                  preInvCompletedFor, anchorCount, midTurnAnchor,
                                  hotTurnAnchor, rewindReplay, wipedPostCompactRead>>
               ELSE
                   \* Atomic invalidation (or already invalidated)
                   LET needInv == ~AlreadyInvalidated(obsKey)
                       newRead == IF needInv /\ InvalidateOnCompact THEN -1 ELSE readCacheEp
                       newInvM == IF needInv THEN obsKey ELSE invMeta
                       newInvS == IF needInv THEN invSeen \cup {obsKey} ELSE invSeen
                   IN  /\ readCacheEp' = newRead
                       /\ invMeta' = newInvM
                       /\ invSeen' = newInvS
                       /\ IF canInj /\ (~AlreadyAnchored(obsEp, obsKey)) THEN
                              \* Proceed to anchor sealing stage
                              /\ pc' = [pc EXCEPT ![p] = "built_anchor"]
                              /\ pTurn0' = [pTurn0 EXCEPT ![p] = isTurn0]
                              /\ pObsEp' = [pObsEp EXCEPT ![p] = obsEp]
                              /\ pObsKey' = [pObsKey EXCEPT ![p] = obsKey]
                              /\ pIsHotShift' = [pIsHotShift EXCEPT ![p] = hotDrf]
                              /\ pIsRewind' = [pIsRewind EXCEPT ![p] = rewRep]
                              /\ UNCHANGED <<preInvCompletedFor, anchorMeta, anchorSeen,
                                             anchorCount, midTurnAnchor, hotTurnAnchor,
                                             rewindReplay, wipedPostCompactRead>>
                          ELSE
                              \* No anchor to inject (mid-turn, guardOnly, or already deduped)
                              /\ preInvCompletedFor' = preInvCompletedFor \cup {txLatestEp}
                              /\ UNCHANGED <<pc, pTurn0, pObsEp, pObsKey, pIsHotShift, pIsRewind,
                                             anchorMeta, anchorSeen, anchorCount, midTurnAnchor,
                                             hotTurnAnchor, rewindReplay, wipedPostCompactRead>>
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, resumedPending,
                   staleCompactDedup, staleResumeDedup>>

\* Step 1b (only when ~AtomicInvalidateAndMark): delayed ClearSessionReads + SetMeta.
\* If another process already invalidated and a fresh post-compact read was recorded
\* (readCacheEp = txLatestEp), this delayed clear wipes the fresh post-compact read!
PreInvDelayedInvalidate(p) ==
    /\ pc[p] = "checked_inv"
    /\ LET ep     == pObsEp[p]
           key    == pObsKey[p]
           canInj == (~guardOnlyCfg) /\ (IF Turn0Gate THEN pTurn0[p] ELSE TRUE)
       IN  /\ wipedPostCompactRead' = (wipedPostCompactRead \/ (InvalidateOnCompact /\ readCacheEp = txLatestEp /\ txLatestEp > 0))
           /\ readCacheEp' = IF InvalidateOnCompact THEN -1 ELSE readCacheEp
           /\ invMeta' = key
           /\ invSeen' = invSeen \cup {key}
           /\ IF canInj /\ (~AlreadyAnchored(ep, key)) THEN
                  /\ pc' = [pc EXCEPT ![p] = "built_anchor"]
                  /\ UNCHANGED preInvCompletedFor
              ELSE
                  /\ pc' = [pc EXCEPT ![p] = "idle"]
                  /\ preInvCompletedFor' = preInvCompletedFor \cup {ep}
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, anchorMeta,
                   anchorSeen, pTurn0, pObsEp, pObsKey, pIsHotShift, pIsRewind,
                   resumedPending, anchorCount, midTurnAnchor, hotTurnAnchor,
                   rewindReplay, staleCompactDedup, staleResumeDedup>>

\* Step 2a: Sealed transaction commits and emits Anchor atomically (CommitBeforeEmit=TRUE
\* or normal non-failing commit).
\* When SealedAnchorDedup=TRUE, re-checks AlreadyAnchored inside BEGIN IMMEDIATE.
\* When SealedAnchorDedup=FALSE, skips the inside-tx re-check (both concurrent procs emit!).
PreInvSealAndEmit(p) ==
    /\ pc[p] = "built_anchor"
    /\ LET ep  == pObsEp[p]
           key == pObsKey[p]
       IN  IF SealedAnchorDedup /\ AlreadyAnchored(ep, key) THEN
               \* Deduplicated inside BEGIN IMMEDIATE -> emit {} (fail-open NoOp)
               /\ pc' = [pc EXCEPT ![p] = "idle"]
               /\ preInvCompletedFor' = preInvCompletedFor \cup {ep}
               /\ UNCHANGED <<anchorMeta, anchorSeen, anchorCount, midTurnAnchor,
                              hotTurnAnchor, rewindReplay>>
           ELSE
               /\ anchorMeta' = key
               /\ anchorSeen' = anchorSeen \cup {key}
               /\ anchorCount' = [anchorCount EXCEPT ![ep] = @ + 1]
               /\ midTurnAnchor' = (midTurnAnchor \/ ~pTurn0[p])
               /\ hotTurnAnchor' = (hotTurnAnchor \/ pIsHotShift[p])
               /\ rewindReplay' = (rewindReplay \/ pIsRewind[p] \/ (\E e2 \in EpDomain : e2 > ep /\ anchorCount[e2] > 0))
               /\ pc' = [pc EXCEPT ![p] = "idle"]
               /\ preInvCompletedFor' = preInvCompletedFor \cup {ep}
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, readCacheEp,
                   invMeta, invSeen, pTurn0, pObsEp, pObsKey, pIsHotShift, pIsRewind,
                   resumedPending, staleCompactDedup, wipedPostCompactRead,
                   staleResumeDedup>>

\* Step 2b (only when ~CommitBeforeEmit): runner.go:198 emits Anchor to stdout BEFORE
\* store.go:152 COMMIT, and COMMIT then fails (ROLLBACK), leaving anchorMeta unwritten!
PreInvEmitThenCommitFails(p) ==
    /\ ~CommitBeforeEmit
    /\ pc[p] = "built_anchor"
    /\ LET ep  == pObsEp[p]
           key == pObsKey[p]
       IN  /\ (~SealedAnchorDedup) \/ (~AlreadyAnchored(ep, key))
           /\ anchorCount' = [anchorCount EXCEPT ![ep] = @ + 1]
           /\ midTurnAnchor' = (midTurnAnchor \/ ~pTurn0[p])
           /\ hotTurnAnchor' = (hotTurnAnchor \/ pIsHotShift[p])
           /\ rewindReplay' = (rewindReplay \/ pIsRewind[p] \/ (\E e2 \in EpDomain : e2 > ep /\ anchorCount[e2] > 0))
           /\ pc' = [pc EXCEPT ![p] = "idle"]
           /\ preInvCompletedFor' = preInvCompletedFor \cup {ep}
           \* ROLLBACK: anchorMeta and anchorSeen are UNCHANGED!
    /\ UNCHANGED <<compactions, txLatestEp, txHasPrevEp, txPrevEp, overTail,
                   epAfterTail, tailShift, rewinds, guardOnlyCfg, readCacheEp,
                   invMeta, invSeen, anchorMeta, anchorSeen, pTurn0, pObsEp,
                   pObsKey, pIsHotShift, pIsRewind, resumedPending,
                   staleCompactDedup, wipedPostCompactRead, staleResumeDedup>>

Next ==
    \/ GrowPastTailWindow
    \/ HotTurnTailShift
    \/ Compact
    \/ RewindToPrevEpisode
    \/ PreToolRead
    \/ CtxResume
    \/ \E p \in Procs, isTurn0 \in BOOLEAN : PreInvStart(p, isTurn0)
    \/ \E p \in Procs : PreInvDelayedInvalidate(p)
    \/ \E p \in Procs : PreInvSealAndEmit(p)
    \/ \E p \in Procs : PreInvEmitThenCommitFails(p)

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Safety invariants                                                       *)

\* 1. Never inject a post-compact anchor on a mid-turn invocation (invocationNum > 0).
NoMidTurnAnchorPollution == ~midTurnAnchor

\* 2. Never inject a duplicate anchor solely because hot turns shifted the 256 KiB tail window.
NoHotTurnAnchorInjection == ~hotTurnAnchor

\* 3. Never re-inject an anchor for an earlier compaction episode (via rewind or overwritten scalar key).
NoStaleEpisodeReplay == ~rewindReplay

\* 4. Every logical compaction episode emits at most one Anchor across concurrent/retried calls.
SingleShotAnchorPerEpisode == \A e \in EpDomain : anchorCount[e] <= 1

\* 5. After PreInvocation completes for a compaction, read_file never hits stale pre-compact file_reads.
NoStaleReadDedupAfterCompact == ~staleCompactDedup

\* 6. A delayed ClearSessionReads never wipes a fresh post-compact read recorded after recovery.
NoPostCompactReadWipe == ~wipedPostCompactRead

\* 7. After ctx_resume succeeds, read_file never hits stale pre-resume file_reads.
NoStaleReadDedupAfterResume == ~staleResumeDedup

Symm == Permutations(Procs)

=============================================================================
