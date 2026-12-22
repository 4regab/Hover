package office

import (
	"bytes"
	"flag"
	"fmt"
	"image"
	"image/png"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// -update writes testdata's pictures from this run.
var update = flag.Bool("update", false, "write the golden pictures in testdata")

// The wall clock at 21:14, colon lit and unlit, against its golden pictures. The digits
// are rectangles, so every pixel must match: the clock once drew 21 as 81 (Pixelify
// Sans's bold 2 at that size), which a compile and a glance at the code didn't catch.
func TestClockGolden(t *testing.T) {
	o := NewOffice(1240, 760, true)
	at := time.Date(2026, 12, 21, 21, 14, 0, 0, time.UTC)
	for _, c := range []struct {
		name string
		sec  int
	}{{"clock", 0}, {"clock-off", 1}} {
		ms := float64(at.Add(time.Duration(c.sec) * time.Second).UnixMilli())
		o.WallClock = func() (float64, int) { return ms, 0 }
		o.DrawClock()
		cv := o.Canvases[TexClock]
		img := &image.NRGBA{Pix: cv.RGBA(), Stride: cv.W * 4, Rect: image.Rect(0, 0, cv.W, cv.H)}
		file := filepath.Join("testdata", c.name+".png")
		if *update {
			var b bytes.Buffer
			if err := png.Encode(&b, img); err != nil {
				t.Fatal(err)
			}
			if err := os.MkdirAll("testdata", 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(file, b.Bytes(), 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		if err := sameAs(img, file); err != nil {
			t.Errorf("%s: %v (go test ./internal/office -run Golden -update writes it again)", c.name, err)
		}
	}
}

func sameAs(got *image.NRGBA, file string) error {
	f, err := os.Open(file)
	if err != nil {
		return err
	}
	defer f.Close()
	want, err := png.Decode(f)
	if err != nil {
		return err
	}
	if want.Bounds() != got.Bounds() {
		return fmt.Errorf("%v, the golden is %v", got.Bounds(), want.Bounds())
	}
	off := 0
	for y := 0; y < got.Rect.Dy(); y++ {
		for x := 0; x < got.Rect.Dx(); x++ {
			a := got.NRGBAAt(x, y)
			r, g, b, al := want.At(x, y).RGBA()
			// Both as straight 8-bit colour: a fully clear pixel's colour doesn't count.
			wa := uint8(al >> 8)
			if a.A != wa || a.A != 0 && (a.R != uint8(r*0xffff/max(al, 1)>>8) || a.G != uint8(g*0xffff/max(al, 1)>>8) || a.B != uint8(b*0xffff/max(al, 1)>>8)) {
				off++
			}
		}
	}
	if off > 0 {
		return fmt.Errorf("%d pixels differ from %s", off, file)
	}
	return nil
}
