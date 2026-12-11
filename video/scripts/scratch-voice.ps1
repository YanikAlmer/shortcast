# Scratch voice: reads each segment's lines with Windows' built-in speech (System.Speech, offline) into one WAV
# per segment, and records when each word starts (the SpeakProgress events). Run by scripts/scratch-voice.mjs
# with Windows PowerShell 5.1 (powershell.exe), where System.Speech is available.
#
#   -Jobs  a JSON file: [{ "id", "voice", "rate", "lines": ["..."] }]
#   -Out   the folder for <id>.wav and <id>.sapi.json
param([Parameter(Mandatory = $true)][string]$Jobs, [Parameter(Mandatory = $true)][string]$Out)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Speech
# The events arrive on the speech engine's own thread, so they are collected in C#, not in a script block.
Add-Type -ReferencedAssemblies "System.Speech" -TypeDefinition @"
using System;
using System.Globalization;
using System.IO;
using System.Speech.AudioFormat;
using System.Speech.Synthesis;
using System.Text;

public static class ScratchVoice {
  const int Rate = 16000, BytesPerSecond = Rate * 2;

  // One Speak call per line into one stream. A word's character position is its place in that line, and its
  // time is the line's start in the stream (measured in bytes, so it is exact) plus the engine's position
  // inside the call.
  public static string Run(string voice, int rate, string[] lines, string wav) {
    var sb = new StringBuilder("[");
    var audio = new MemoryStream();
    using (var s = new SpeechSynthesizer()) {
      try { s.SelectVoice(voice); } catch (Exception) { }
      s.Rate = rate;
      // 16 kHz is the voices' own rate. At any other rate the engine still counts AudioPosition in 16 kHz bytes,
      // and every word time comes out late by the ratio of the two rates.
      s.SetOutputToAudioStream(audio, new SpeechAudioFormatInfo(Rate, AudioBitsPerSample.Sixteen, AudioChannel.Mono));
      int[] line = { 0 };
      double[] start = { 0 };
      s.SpeakProgress += (o, e) => {
        if (sb.Length > 1) sb.Append(",");
        sb.Append("{\"line\":").Append(line[0])
          .Append(",\"c\":").Append(e.CharacterPosition)
          .Append(",\"n\":").Append(e.CharacterCount)
          .Append(",\"t\":").Append((start[0] + e.AudioPosition.TotalSeconds).ToString("0.###", CultureInfo.InvariantCulture))
          .Append("}");
      };
      for (int i = 0; i < lines.Length; i++) {
        line[0] = i;
        start[0] = (double)audio.Length / BytesPerSecond;
        s.Speak(lines[i]);
      }
      s.SetOutputToNull();
    }
    var data = audio.ToArray();
    using (var f = new FileStream(wav, FileMode.Create))
    using (var w = new BinaryWriter(f)) {
      w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + data.Length);
      w.Write(Encoding.ASCII.GetBytes("WAVEfmt ")); w.Write(16); w.Write((short)1); w.Write((short)1);
      w.Write(Rate); w.Write(BytesPerSecond); w.Write((short)2); w.Write((short)16);
      w.Write(Encoding.ASCII.GetBytes("data")); w.Write(data.Length); w.Write(data);
    }
    return sb.Append("]").ToString();
  }
  public static string Voices() {
    var sb = new StringBuilder();
    using (var s = new SpeechSynthesizer()) {
      foreach (var v in s.GetInstalledVoices()) if (v.Enabled) sb.Append(v.VoiceInfo.Name).Append("\n");
    }
    return sb.ToString();
  }
}
"@

$jobList = Get-Content -Raw -Encoding UTF8 $Jobs | ConvertFrom-Json
New-Item -ItemType Directory -Force $Out | Out-Null
foreach ($job in $jobList) {
  $wav = Join-Path $Out ($job.id + ".wav")
  $json = [ScratchVoice]::Run([string]$job.voice, [int]$job.rate, [string[]]@($job.lines), $wav)
  [System.IO.File]::WriteAllText((Join-Path $Out ($job.id + ".sapi.json")), $json)
  Write-Output ("voice: " + $job.id)
}
