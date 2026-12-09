//go:build windows && arm64

package islandwin

import (
	"syscall"
	"unsafe"
)

// Implemented in com_arm64.s. The two entry points are never called from Go;
// they are declared so vet's asmdecl check can match them.
func winArm64CallTrampoline()
func winArm64DrawGlyphRunThunk()
func getWinArm64CallTrampolineAddr() uintptr
func getWinArm64DrawGlyphRunThunkAddr() uintptr

var callTrampolineAddr = getWinArm64CallTrampolineAddr()

func drawGlyphRunThunkAddr() uintptr { return getWinArm64DrawGlyphRunThunkAddr() }

// arm64CallFrame is read by winArm64CallTrampoline; keep the field offsets
// (ints 0, floats 64, nstack 128, stack 136) in sync with com_arm64.s.
type arm64CallFrame struct {
	ints   [8]uintptr
	floats [8]uint64
	nstack uintptr
	stack  [comMaxArgs]uintptr
}

// comInvoke calls fn(obj, args...) following AAPCS64: integer/pointer
// arguments take the next free X register, float32 arguments the next free
// V register, and a D2D1_POINT_2F (a two-float HFA) two consecutive V
// registers. Arguments that no longer fit go to 8-byte stack slots in order.
func comInvoke(fn, obj uintptr, sig uint64, args []uintptr) uintptr {
	var f arm64CallFrame
	f.ints[0] = obj
	ni, nf, ns := 1, 0, 0
	for i, v := range args {
		switch argKind((sig >> (2 * uint(i))) & 3) {
		case argFloat:
			if nf < 8 {
				f.floats[nf] = uint64(uint32(v))
				nf++
			} else {
				f.stack[ns] = uintptr(uint32(v))
				ns++
			}
		case argPoint:
			if nf <= 6 {
				f.floats[nf] = uint64(uint32(v))
				f.floats[nf+1] = uint64(uint32(uint64(v) >> 32))
				nf += 2
			} else {
				nf = 8
				f.stack[ns] = v
				ns++
			}
		default:
			if ni < 8 {
				f.ints[ni] = v
				ni++
			} else {
				f.stack[ns] = v
				ns++
			}
		}
	}
	f.nstack = uintptr(ns)
	r, _, _ := syscall.SyscallN(callTrampolineAddr, fn, uintptr(unsafe.Pointer(&f)))
	return r
}
