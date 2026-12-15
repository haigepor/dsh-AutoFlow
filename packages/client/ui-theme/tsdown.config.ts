import { clientBundle } from '../tsdown.client.ts'

export default clientBundle(
  import.meta.dirname,
  ['lib/types/index.js'],
  {
    lib: {
      copy: [{
        from: 'src/styles/{brand-font.css,appearance-font.css,montserrat-*.woff2,misans-*.woff2,jetbrains-mono.ttf,Montserrat-OFL.txt,MiSans-License.txt,JetBrainsMono-OFL.txt}',
        to: 'lib/styles',
      }],
    },
  },
)
