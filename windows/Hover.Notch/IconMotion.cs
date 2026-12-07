using System.Numerics;

namespace Hover.Notch;

/// <summary>
/// What an icon on a button does while the button is hovered (or has the keyboard). Each one is defined once, in
/// <see cref="IconMotions"/>; the icon sets say which one each of their icons gets.
/// </summary>
public enum Motion
{
    /// <summary>Stays still (an icon that only shows something).</summary>
    None,
    /// <summary>Grows to 1.1 and stays there while hovered (the fallback).</summary>
    Grow,
    /// <summary>Turns 90° and stays (plus, close).</summary>
    Quarter,
    /// <summary>Turns 90° more slowly (the settings gear).</summary>
    Gear,
    /// <summary>Turns 180° slowly (the sun).</summary>
    Half,
    /// <summary>Turns 30° back and stays (undo, restore).</summary>
    Back,
    /// <summary>Grows a little and tips (search).</summary>
    Lens,
    /// <summary>Tips from its lower left, as a pen writing (edit, rename, compose).</summary>
    Write,
    /// <summary>Moves a few pixels the way the arrow points, and stays.</summary>
    NudgeUp, NudgeDown, NudgeLeft, NudgeRight, NudgeUpRight,
    /// <summary>One full turn clockwise, once (refresh, retry).</summary>
    Spin,
    /// <summary>One full turn the other way, once (history, try again, reset).</summary>
    SpinBack,
    /// <summary>Rocks to each side and settles, once (the moon, music).</summary>
    Rock,
    /// <summary>A small shake, once (delete).</summary>
    Shake,
    /// <summary>Swings from its top, as a bell rings, once.</summary>
    Ring,
    /// <summary>Grows and comes back, once (heart, star, sparkles).</summary>
    Pulse,
    /// <summary>Grows to 1.15 and comes back, once (the office icon of the view switch).</summary>
    Swell,
    /// <summary>Tips to -10°, then 10°, then upright, about its lower left, once (the chat bubble).</summary>
    Wiggle,
    /// <summary>The outer bars move apart a little while hovered (the menu icon). <see cref="IconPose.Dy"/> is how far the bottom bar moves; the top one moves the other way.</summary>
    Spread,
}

/// <summary>
/// How an icon is drawn at one moment: turned (degrees, clockwise), scaled and moved (moves are a share of the icon's size), about a pivot
/// that is a share of its box (0.5, 0.5 is the centre).
/// </summary>
public readonly record struct IconPose(float Angle, float Scale, float Dx, float Dy, float Px = 0.5f, float Py = 0.5f)
{
    public static readonly IconPose Rest = new(0, 1, 0, 0);

    public bool IsRest => Angle == 0 && Scale == 1 && Dx == 0 && Dy == 0;

    /// <summary>The transform for an icon whose box is (x, y, size, size), in the coordinates it is drawn in.</summary>
    public Matrix3x2 Matrix(float x, float y, float w, float h)
    {
        var c = new Vector2(x + Px * w, y + Py * h);
        return Matrix3x2.CreateScale(Scale, c) * Matrix3x2.CreateRotation(Angle * MathF.PI / 180, c) * Matrix3x2.CreateTranslation(Dx * w, Dy * h);
    }
}

/// <summary>
/// The icons' hover motions and where each one is. One per surface that draws icons (the panels, Settings, the voice card): call
/// <see cref="Frame"/> as a frame starts, ask <see cref="Pose"/> for each icon of a button with whether the button is hot, and keep frames
/// coming while <see cref="Moving"/> is set after the frame. Hover motions that hold (a turn, a nudge, a grow) ease out to their pose in
/// 200 to 600 ms and ease back when the pointer leaves; the ones that play once (a spin, a shake, a ring, a pulse) start when the pointer
/// arrives and finish on their own. Nothing loops. With the system's animations off (<see cref="Allowed"/>) every icon is at rest.
/// </summary>
public sealed class IconMotions
{
    /// <summary>
    /// Whether the system lets things move: the app sets it to Windows' "Animation effects" (Settings, Accessibility, Visual effects).
    /// It is read once a frame, and only when an icon is hot or still moving, so turning the setting off stops the icons at once.
    /// </summary>
    public static Func<bool> Allowed { get; set; } = () => true;

    sealed class Entry
    {
        public bool Hot;
        /// <summary>When <see cref="Hot"/> last changed (a motion that holds) or when the one play began (a motion that plays once).</summary>
        public double Since = double.NegativeInfinity;
        /// <summary>A motion that holds: how far it was (0 to 1) when <see cref="Hot"/> last changed.</summary>
        public float From;
        public double Seen;
    }

    readonly Dictionary<(Motion, int, int, int), Entry> entries = [];
    double now;
    bool? allowed;

    /// <summary>An icon was still on its way somewhere in the frame just drawn: the next frame is wanted in about 16 ms.</summary>
    public bool Moving { get; private set; }

    /// <summary>Starts a frame at the clock in milliseconds. Icons not asked about for a few seconds are forgotten.</summary>
    public void Frame(double nowMs)
    {
        now = nowMs;
        Moving = false;
        allowed = null;
        if (entries.Count > 64)
            foreach (var k in entries.Where(e => nowMs - e.Value.Seen > 3000).Select(e => e.Key).ToList()) entries.Remove(k);
    }

    bool On => allowed ??= Allowed();

    /// <summary>
    /// The pose of an icon at (x, y) whose button is <paramref name="hot"/> (hovered, or focused from the keyboard). Where the icon is
    /// tells one icon from another; <paramref name="layer"/> keeps apart icons in different coordinates (the thread and the panels).
    /// </summary>
    public IconPose Pose(Motion m, float x, float y, bool hot, int layer = 0)
    {
        if (m == Motion.None) return IconPose.Rest;
        var key = (m, (int)MathF.Round(x), (int)MathF.Round(y), layer);
        if (!entries.TryGetValue(key, out var e))
        {
            // An icon that has never been hot needs nothing kept.
            if (!hot) return IconPose.Rest;
            e = entries[key] = new Entry();
        }
        e.Seen = now;
        if (!On)
        {
            e.Hot = hot;
            e.From = hot ? 1 : 0;
            e.Since = double.NegativeInfinity;
            return IconPose.Rest;
        }
        var (ms, once) = Timing(m);
        if (once)
        {
            if (hot && !e.Hot && now - e.Since >= ms) e.Since = now;
            e.Hot = hot;
            var p = (now - e.Since) / ms;
            if (p >= 1 || p < 0) return IconPose.Rest;
            Moving = true;
            return Once(m, (float)p);
        }
        var v = Level(e, ms);
        if (hot != e.Hot)
        {
            e.From = v;
            e.Hot = hot;
            e.Since = now;
        }
        v = Level(e, ms);
        if (v != (e.Hot ? 1 : 0)) Moving = true;
        return v <= 0 ? IconPose.Rest : Held(m, v);
    }

    /// <summary>How far (0 to 1) a motion that holds is: eased out from where it was toward hot or rest, in a time for the distance left.</summary>
    float Level(Entry e, double ms)
    {
        float to = e.Hot ? 1 : 0;
        var dist = Math.Abs(to - e.From);
        if (dist < 0.001f) return to;
        var t = (now - e.Since) / (ms * dist);
        return t >= 1 ? to : e.From + (to - e.From) * EaseOut((float)Math.Max(t, 0));
    }

    static float EaseOut(float t) => 1 - (1 - t) * (1 - t) * (1 - t);

    /// <summary>How long a motion takes, in milliseconds, and whether it plays once (true) or holds while hot.</summary>
    static (double Ms, bool Once) Timing(Motion m) => m switch
    {
        Motion.Grow => (200, false),
        Motion.Quarter => (260, false),
        Motion.Gear => (500, false),
        Motion.Half => (600, false),
        Motion.Back => (280, false),
        Motion.Lens => (240, false),
        Motion.Write => (240, false),
        Motion.NudgeUp or Motion.NudgeDown or Motion.NudgeLeft or Motion.NudgeRight or Motion.NudgeUpRight => (200, false),
        Motion.Spin or Motion.SpinBack => (600, true),
        Motion.Rock => (600, true),
        Motion.Shake => (420, true),
        Motion.Ring => (600, true),
        Motion.Pulse => (380, true),
        Motion.Swell => (320, true),
        Motion.Wiggle => (460, true),
        Motion.Spread => (220, false),
        _ => (200, false),
    };

    /// <summary>The pose of a motion that holds, <paramref name="v"/> of the way (eased) from rest.</summary>
    static IconPose Held(Motion m, float v)
    {
        // A nudge is 12 % of the icon: 2 px on a 16 px icon.
        const float n = 0.12f;
        return m switch
        {
            Motion.Grow => new(0, 1 + 0.1f * v, 0, 0),
            Motion.Quarter or Motion.Gear => new(90 * v, 1, 0, 0),
            Motion.Half => new(180 * v, 1, 0, 0),
            Motion.Back => new(-30 * v, 1, 0, 0),
            Motion.Lens => new(-10 * v, 1 + 0.1f * v, 0, 0),
            Motion.Write => new(-14 * v, 1, 0, 0, 0.15f, 0.85f),
            Motion.NudgeUp => new(0, 1, 0, -n * v),
            Motion.NudgeDown => new(0, 1, 0, n * v),
            Motion.NudgeLeft => new(0, 1, -n * v, 0),
            Motion.NudgeRight => new(0, 1, n * v, 0),
            Motion.NudgeUpRight => new(0, 1, 0.8f * n * v, -0.8f * n * v),
            Motion.Spread => new(0, 1, 0, 0.1f * v),
            _ => IconPose.Rest,
        };
    }

    /// <summary>The pose of a motion that plays once, <paramref name="p"/> of the way through (0 to 1).</summary>
    static IconPose Once(Motion m, float p)
    {
        // A swing that dies away: so many half swings over the play, smaller each time.
        static float Swing(float p, float halves) => MathF.Sin(p * halves * MathF.PI) * (1 - p);
        // 0 to -10° to 10° to 0°, each leg eased: the pose at the third marks of the play.
        static float Wiggle(float p)
        {
            static float Leg(float a, float b, float t) { t = Math.Clamp(t, 0, 1); return a + (b - a) * (t * t * (3 - 2 * t)); }
            return p < 1f / 3 ? Leg(0, -10, p * 3) : p < 2f / 3 ? Leg(-10, 10, p * 3 - 1) : Leg(10, 0, p * 3 - 2);
        }
        return m switch
        {
            Motion.Spin => new(360 * EaseOut(p), 1, 0, 0),
            Motion.SpinBack => new(-360 * EaseOut(p), 1, 0, 0),
            Motion.Rock => new(-16 * Swing(p, 3), 1, 0, 0),
            Motion.Shake => new(9 * Swing(p, 6), 1, 0, 0),
            Motion.Ring => new(18 * Swing(p, 5), 1, 0, 0, 0.5f, 0.08f),
            Motion.Pulse => new(0, 1 + 0.18f * MathF.Sin(p * MathF.PI), 0, 0),
            Motion.Swell => new(0, 1 + 0.15f * MathF.Sin(p * MathF.PI), 0, 0),
            Motion.Wiggle => new(Wiggle(p), 1, 0, 0, 0.1f, 0.9f),
            _ => IconPose.Rest,
        };
    }
}
