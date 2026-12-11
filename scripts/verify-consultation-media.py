"""Use two headless RTC clients and generated media. No capture devices or recording."""

import asyncio
import json
import sys

import numpy as np
from livekit import rtc


async def verify(credentials):
    rooms = [rtc.Room(), rtc.Room()]
    received = [{}, {}]
    tasks = set()

    async def observe(index, track):
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            stream = rtc.AudioStream(track)
            async for event in stream:
                if np.abs(np.frombuffer(event.frame.data, dtype=np.int16)).max() > 250:
                    received[index]["audio"] = True
                    break
        else:
            stream = rtc.VideoStream(track)
            async for event in stream:
                if event.frame.width == 160 and event.frame.height == 120:
                    received[index]["video"] = True
                    break
        await stream.aclose()

    for index, room in enumerate(rooms):

        def subscribe(track, publication, participant, i=index):
            if participant.identity == ("patient" if i == 0 else "doctor"):
                task = asyncio.create_task(observe(i, track))
                tasks.add(task)

        room.on("track_subscribed", subscribe)

    try:
        for room, cred in zip(rooms, credentials):
            await room.connect(cred["url"], cred["token"])
        audio = [rtc.AudioSource(48000, 1) for _ in rooms]
        video = [rtc.VideoSource(160, 120) for _ in rooms]
        for i, room in enumerate(rooms):
            for track, source in [
                (
                    rtc.LocalAudioTrack.create_audio_track("tone", audio[i]),
                    rtc.TrackSource.SOURCE_MICROPHONE,
                ),
                (
                    rtc.LocalVideoTrack.create_video_track("pattern", video[i]),
                    rtc.TrackSource.SOURCE_CAMERA,
                ),
            ]:
                await room.local_participant.publish_track(
                    track, rtc.TrackPublishOptions(source=source)
                )
        for tick in range(600):
            for i in range(2):
                wave = (
                    np.sin(
                        2
                        * np.pi
                        * (440 + i * 220)
                        * (np.arange(960) + tick * 960)
                        / 48000
                    )
                    * 6000
                ).astype(np.int16)
                await audio[i].capture_frame(
                    rtc.AudioFrame(wave.tobytes(), 48000, 1, 960)
                )
                if tick % 3 == 0:
                    pixels = bytes([(tick * 3) % 255, 60 + i * 100, 120, 255]) * (
                        160 * 120
                    )
                    video[i].capture_frame(
                        rtc.VideoFrame(160, 120, rtc.VideoBufferType.RGBA, pixels)
                    )
            if all(len(result) == 2 for result in received):
                print(
                    "Decoded remote audio and 160x120 video at both the patient and doctor clients."
                )
                return
            await asyncio.sleep(0.02)
        raise RuntimeError(f"Missing remote media: {received}")
    finally:
        for room in rooms:
            await room.disconnect()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


asyncio.run(asyncio.wait_for(verify(json.load(sys.stdin)), timeout=60))
