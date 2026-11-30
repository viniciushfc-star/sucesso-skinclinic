# Modelo anatômico SkinClinic

## `skinclinic-body-v2.glb` (mapa 3D atual)

| Campo | Valor |
| --- | --- |
| Arquivo | `vendor/anatomia/skinclinic-body-v2.glb` |
| Formato | glTF binary (`.glb`) |
| Origem | [Innerscene](https://www.innerscene.com/tools/library/3d-parts/female-base-mesh-3d-person-rigged-a-pose-dba97ed5) female base mesh A-pose, adaptado de assets MakeHuman CC0 |
| Licença | [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) |
| Identificador persistente | `skinclinic-body` |
| Versão de coordenadas | `6` (malha feminina MakeHuman/Innerscene, pés em y=0, altura 1.7; biquíni e cabelo pintados na malha) |

## `skinclinic-body-v1.glb` (arquivo anterior)

| Campo | Valor |
| --- | --- |
| Arquivo | `vendor/anatomia/skinclinic-body-v1.glb` |
| Origem | Malha base MakeHuman (personagem feminino em pose de referência) |
| Licença | [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/) |

Carregamento: `GLTFLoader` do Three.js r160 (jsDelivr, mesmo CDN já usado pelo Chart.js no `dashboard.html`), sob demanda ao abrir a ficha de injetáveis.

Marcações gravam `modelo_id` + `modelo_versao` + posição local na malha. Se o arquivo GLB mudar de geometria, suba `versao` — pontos da versão antiga não são projetados em silêncio para a malha nova.
