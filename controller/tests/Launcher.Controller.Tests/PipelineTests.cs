using Launcher.Controller.Engine;
using Xunit;

namespace Launcher.Controller.Tests;

public class PipelineTests
{
    [Fact]
    public void Neutral_profile_is_passthrough_and_untouched()
    {
        var pipeline = new ControllerPipeline(ControllerProfile.Neutral);
        Assert.True(pipeline.IsPassthrough);
        var input = new GamepadState { Buttons = 0x1000, ThumbLX = 1234, ThumbRY = -32768, LeftTrigger = 17 };
        pipeline.Process(in input, out var output);
        Assert.Equal(input, output);
    }

    [Fact]
    public void Default_profile_kills_stick_noise_and_keeps_buttons()
    {
        var pipeline = new ControllerPipeline(new ControllerProfile());
        var input = new GamepadState { Buttons = 0xF00F, ThumbLX = 1500, ThumbLY = -1200, ThumbRX = 32767 };
        pipeline.Process(in input, out var output);
        Assert.Equal(0, output.ThumbLX);
        Assert.Equal(0, output.ThumbLY);
        Assert.Equal(32767, output.ThumbRX);
        Assert.Equal(0xF00F, output.Buttons);
    }

    [Fact]
    public void Axis_conversions_cover_the_full_range()
    {
        Assert.Equal(-1f, Axis.ToUnit(short.MinValue));
        Assert.Equal(1f, Axis.ToUnit(short.MaxValue));
        Assert.Equal(short.MinValue, Axis.ToShort(-1f));
        Assert.Equal(short.MaxValue, Axis.ToShort(1f));
        Assert.Equal(short.MaxValue, Axis.ToShort(3f));
        Assert.Equal((byte)255, Axis.ToByte(1.2f));
    }

    [Fact]
    public void Trigger_deadzone_and_curve()
    {
        var t = new TriggerProcessor(new TriggerSettings { InnerDeadzone = 0.1f, OuterDeadzone = 0.1f });
        Assert.Equal(0f, t.Process(0.05f));
        Assert.Equal(0.5, t.Process(0.5f), 1e-4);
        Assert.Equal(1f, t.Process(0.95f));
    }

    [Fact]
    public void Pipeline_allocates_nothing()
    {
        var pipeline = new ControllerPipeline(new ControllerProfile { LeftTrigger = new TriggerSettings { InnerDeadzone = 0.05f } });
        var input = new GamepadState { ThumbLX = 20000, ThumbLY = 10000, LeftTrigger = 128 };
        pipeline.Process(in input, out _);
        long before = GC.GetAllocatedBytesForCurrentThread();
        for (int i = 0; i < 100_000; i++)
        {
            input.ThumbLX = (short)(i % 30000);
            pipeline.Process(in input, out _);
        }
        Assert.Equal(0L, GC.GetAllocatedBytesForCurrentThread() - before);
    }
}
