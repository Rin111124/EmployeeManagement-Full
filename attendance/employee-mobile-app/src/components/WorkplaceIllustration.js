import React from 'react';
import Svg, { Circle, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

// Scalable artwork for the employee entrance. The lower edge sits behind the form.
function Tree({ x, y, scale = 1, color = '#2573C0' }) {
  return (
    <G transform={`translate(${x} ${y}) scale(${scale})`}>
      <Path d="M0 0C-18 0-11-37 0-42C11-37 18 0 0 0Z" fill={color} />
      <Path d="M0 8V-30M0-10L-6-18M0-18L5-24" stroke="#164889" strokeWidth="1.5" strokeLinecap="round" />
    </G>
  );
}

export default React.memo(function WorkplaceIllustration() {
  return (
    <Svg viewBox="0 0 400 174" width="100%" height="100%" preserveAspectRatio="xMidYMax slice">
      <Defs>
        <LinearGradient id="morning" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0" stopColor="#E6F2FF" />
          <Stop offset="0.74" stopColor="#FBFDFF" />
        </LinearGradient>
        <LinearGradient id="glass" x1="0%" y1="0%" x2="30%" y2="100%">
          <Stop offset="0" stopColor="#71C4FA" />
          <Stop offset="1" stopColor="#2D70DB" />
        </LinearGradient>
      </Defs>
      <Rect width="400" height="174" fill="url(#morning)" />
      <Circle cx="290" cy="63" r="36" fill="#FFE2A1" />
      <Circle cx="290" cy="63" r="29" fill="#FFCC6D" />
      <Path fill="#FFF" d="M-15 50H97Q95 40 78 40C72 19 39 19 32 36Q12 31-15 50M300 44H417V27Q387 18 378 29C369 11 341 12 336 32Q310 28 300 44M173 70H246Q239 59 228 62Q217 39 197 59Q182 57 173 70" />
      <Path d="M212 25q6-1 9 5q2-6 9-7M239 13q4-1 7 3q2-4 7-5M245 36q4-1 6 3q2-4 6-5"
        fill="none" stroke="#497BB4" strokeWidth="1.8" strokeLinecap="round" />
      <Path fill="#CDE5FC" d="M0 92H17V74H34V83H42V59H67V101H164V84H188V91H203V78H224V103H275V88H305V71H339V60H353V53H375V83H400V160H0Z" />
      <Path fill="#A6D1F9" d="M0 72H15V108H52V91H74V128H184V101H206V117H289V93H326V84H351V103H400V166H0Z" />
      {/* Glazed office tower and the lower side wing */}
      <Path d="M104 41V28L117 24L127 27V42" fill="#65A3EC" />
      <Path d="M65 147V47L128 30V147Z" fill="#F5FBFF" />
      <Path d="M128 30L174 48V147H128Z" fill="#275AB0" />
      <Path d="M72 147V53L121 40V147Z" fill="url(#glass)" />
      <Path d="M73 102L115 42L121 40V68L73 135Z" fill="#FFF" opacity="0.16" />
      <Path d="M83 50V145M96 46V145M109 43V145M71 68L122 57M71 84L122 75M71 100L122 93M71 116L122 111"
        fill="none" stroke="#EAF7FF" strokeWidth="2.4" />
      <Path d="M137 45L166 55M137 63L166 71M137 81L166 87M137 99L166 103" stroke="#79B2F1" strokeWidth="7" />
      <Path fill="#F7FCFF" d="M0 95L49 81L88 93V153H0Z" />
      <Path fill="#508FE0" d="M49 81L88 93V153H49Z" />
      <Path fill="#70B6F1" d="M0 102L41 91V100L0 110ZM0 120L41 112V120L0 128Z" />
      {/* Factory roof, high windows and loading bays */}
      <Path fill="#528FE3" d="M312 120L316 51H327L330 120ZM344 120L347 68H358L361 120Z" />
      <Path stroke="#F5FAFF" strokeWidth="5" d="M315 60H328M315 70H328M346 77H359M346 87H359" />
      <Path fill="#2058B2" d="M194 108L238 79L256 94L291 74L315 94L343 81L383 104V151H194Z" />
      <Path fill="#F3F9FF" d="M208 103L238 85V103L291 80V103L343 86V154H208Z" />
      <Path fill="#9CD1FF" d="M219 103L234 95V103ZM256 103L285 90V103ZM312 103L337 94V103Z" />
      <Path fill="#427ED6" d="M343 86L383 105V153H343Z" />
      <Path fill="#89BDF5" d="M208 110H343V120H208Z" />
      <Path d="M250 109V121M269 109V121M288 109V121M307 109V121M326 109V121" stroke="#F3F9FF" strokeWidth="3" />
      <Path d="M252 149V127H273V149M283 149V127H304V149M314 149V127H335V149" fill="#487BC7" />
      <Path d="M108 92L196 83L234 98V154H108Z" fill="#174894" />
      <Path d="M108 92L196 83V154H108Z" fill="#EFF8FF" />
      <Path d="M116 101L187 94V109L116 115ZM116 123L187 118V148H116Z" fill="url(#glass)" />
      <Path d="M130 98V146M145 98V146M160 96V146M175 93V146" stroke="#DBF0FF" strokeWidth="2" />
      <Path d="M0 144H400V174H0Z" fill="#2B66B9" />
      <Tree x={30} y={143} scale={1.34} color="#3B94BF" />
      <Tree x={54} y={146} scale={0.91} color="#2561B4" />
      <Tree x={98} y={142} scale={0.75} color="#389EC8" />
      <Tree x={206} y={144} scale={0.7} color="#59B9CE" />
      <Tree x={230} y={143} scale={0.93} color="#237BB1" />
      <Tree x={359} y={142} scale={1.2} color="#3195BB" />
      <Tree x={383} y={143} scale={1.5} color="#236BB4" />
      <Path fill="#163F89" d="M0 139Q18 115 40 141Q62 127 76 144H312Q333 126 354 141Q377 120 400 130V174H0Z" />
    </Svg>
  );
});
