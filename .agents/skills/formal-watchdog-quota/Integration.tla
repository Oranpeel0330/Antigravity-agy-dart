---------------------------- MODULE Integration ----------------------------
EXTENDS Quota
\* A legacy manual success is reachable from an empty Fetcher. Project its
\* periodic snapshot into the row, then use the Windows reset caller.
IslandInit == Init /\ q.enabled /\ ~q.persisted
Click == q.starts = 0 /\ FetchBegin /\ q'.manual
IslandReset ==
    /\ q.pc = "idle" /\ q.starts = 1 /\ Crossed
    /\ q' = [q EXCEPT !.origin = "island", !.manual = ~RespectOrigin, !.pc = "gate"]
IslandNext == Click \/ IslandReset \/ Advance \/ ManualGate \/ AutoGate \/ StartCall
           \/ LegacyPreflight \/ CheckedPreflight \/ ExecuteUsage \/ SuccessfulUsage
           \/ Persist \/ FinishCall
IntegrationSpec == IslandInit /\ [][IslandNext]_q
=============================================================================
