# 영상 작업실

**픽셀아트 캐릭터와 소품으로 짧은 영상을 만드는 데스크톱 앱입니다.**

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/preview-still.webp">
  <img src="docs/preview.webp" width="100%" alt="낡은 종탑에서 톱니바퀴가 떨어지고 종이 울리는 픽셀아트 영상입니다. 아래는 왼쪽부터 등불을 든 인물의 이동을 정하는 화면, 구조 드론의 경로, 경주 장면의 편집 화면입니다.">
</picture>

## 왜 만들었나

게임을 소개하거나 장면을 설명하려면 영상이 필요하지만, 일반 편집기는 픽셀아트의 컷과 크기를 다루기 불편합니다. 영상 작업실은 게임에 쓰던 그림을 그대로 놓고 움직이며, 장면별로 고친 결과를 비교하게 합니다.

## 할 수 있는 일

- **장면 편집**: 캐릭터와 소품, 글자, 선 그림을 놓고 이동과 보는 방향을 정합니다.
- **시간 맞추기**: 동작과 소리를 재생 바에서 끌어 맞춥니다.
- **코멘트로 고치기**: 고칠 곳에 코멘트를 달아 AI에게 보내고, 바뀐 장면을 전과 비교합니다.
- **영상으로 내보내기**: 장면을 이어 MP4로 만듭니다. FFmpeg가 필요합니다.

## 함께 쓰는 앱

혼자서도 게임을 끝까지 만들 수 있도록 하는 일마다 앱을 나눴습니다. 앱끼리는 서로의 코드를 불러오지 않고, 정해 둔 형식의 파일로 결과를 주고받습니다.

| 앱 | 하는 일 |
|---|---|
| [game-planner](https://github.com/LeeLeeLeeee/game-planner) | 세계관부터 레벨까지 게임을 기획합니다 |
| [aixel](https://github.com/LeeLeeLeeee/aixel) | 픽셀아트 캐릭터, 타일, 이펙트를 만듭니다 |
| [aixel-paint](https://github.com/LeeLeeLeeee/aixel-paint) | 매끈한 2D 캐릭터, 소품, 배경을 그립니다 |
| [aixel-3d](https://github.com/LeeLeeLeeee/aixel-3d) | 3D 모델을 움직여 2D 게임용 그림으로 뽑습니다 |
| [game-workbench](https://github.com/LeeLeeLeeee/game-workbench) | 그림을 받아 방과 스킬을 만들고 Godot에서 실행합니다 |
| **video-workbench** (이 앱) | 게임 그림으로 짧은 영상을 만듭니다 |

## 실행

사용한 기술: Electron, React, TypeScript, FFmpeg

```sh
npm install
npm run dev
```

보기 영상 두 편은 [samples](samples/)에, 처음 세운 기획은 [기획 문서](docs/plan.md)에 있습니다.
