# 톨의 세 갈래 길

앱에서 `톨의-세-갈래-길` 폴더를 열면 4초씩 세 장면을 볼 수 있습니다. 프로젝트에 그림을 모두 넣어 두었습니다.

- 톨의 기준 그림과 걷기 6컷은 W233에서 다리를 새로 그린 `draw-new/walk4/base4.png`와 `out/cut-1.png`부터 `cut-6.png`까지입니다.
- 마법사, 전령, 기사는 W233의 `part-swap`에서 각각 `hat`, `cape`, `key`의 `attached.png`를 사용했습니다.
- 종이 배경 세 장은 W234 시연의 배경 그리기 코드를 바탕으로 점, 선, 원을 직접 그렸습니다. 외부 텍스처는 쓰지 않았습니다.
- 글자는 macOS에 설치된 Apple SD Gothic Neo로 그립니다. 글꼴 파일은 포함하지 않았습니다. 다른 환경에서는 기본 산세리프 글꼴로 표시되며 글자 폭과 이미지 해시가 달라질 수 있습니다.

저장소 루트에서 `npm run build` 후 아래 명령으로 두 번째 씬의 1.2초 지점을 `still.png`로 저장할 수 있습니다.

```sh
cd samples/톨의-세-갈래-길
../../node_modules/.bin/electron ../../out/main/film.js still 02 --at 1.2
```

같은 위치에서 마지막 인자를 `sheet`로 바꾸면 씬별 처음·중간·마지막 프레임을 모은 `sheet.png`를 만듭니다. `check`는 검수 결과를 출력합니다. `render`는 전체 영상, `render --scene 02`는 두 번째 씬을 무음 `render.mp4`로 저장합니다. 영상 출력에는 FFmpeg와 ffprobe가 필요합니다.
