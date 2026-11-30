export function RestaurantFlowIllustration() {
  return (
    <svg
      viewBox="0 0 760 500"
      role="img"
      aria-labelledby="restaurant-flow-title restaurant-flow-description"
      className="h-auto w-full overflow-visible"
    >
      <title id="restaurant-flow-title">A restaurant order moving from a guest’s phone to the kitchen</title>
      <desc id="restaurant-flow-description">A Tap Bite QR menu sends an order to TableTapy’s floor plan and on to a printed kitchen ticket.</desc>
      <defs>
        <filter id="flow-shadow" x="-25%" y="-25%" width="150%" height="170%">
          <feDropShadow dx="0" dy="11" stdDeviation="13" floodColor="#37231F" floodOpacity="0.12" />
        </filter>
        <linearGradient id="flow-paper" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor="#F8F7F4" />
        </linearGradient>
      </defs>

      <rect x="7" y="7" width="746" height="486" rx="30" fill="#F6F4F2" />
      <path d="M223 246 C252 246 249 180 277 180 H517 C552 180 535 314 568 314" fill="none" stroke="#DBA59D" strokeWidth="2" strokeDasharray="4 7" />
      <circle cx="244" cy="223" r="4" fill="#E46254" />
      <circle cx="548" cy="257" r="4" fill="#E46254" />

      {/* Guest phone */}
      <g filter="url(#flow-shadow)">
        <rect x="34" y="52" width="196" height="380" rx="35" fill="#252426" />
        <rect x="41" y="59" width="182" height="366" rx="29" fill="#FBFAF8" />
        <rect x="96" y="68" width="72" height="13" rx="7" fill="#252426" />
        <text x="58" y="91" fill="#262626" fontSize="9" fontFamily="Arial, sans-serif">9:41</text>
        <text x="183" y="91" fill="#262626" fontSize="9" fontFamily="Arial, sans-serif">•••</text>
        <image href="/tap-bite-logo.png" x="58" y="106" width="40" height="40" preserveAspectRatio="xMidYMid slice" />
        <text x="107" y="124" fill="#202020" fontSize="14" fontWeight="700" fontFamily="Arial, sans-serif">Tap Bite</text>
        <text x="108" y="139" fill="#77716F" fontSize="7" letterSpacing="1.4" fontFamily="Arial, sans-serif">DINE-IN</text>
        <rect x="183" y="108" width="25" height="28" rx="9" fill="#FFFFFF" stroke="#E7E2E0" />
        <path d="M191 117h9l-1 11h-7l-1-11Zm2 0a2.5 2.5 0 0 1 5 0" fill="none" stroke="#5D5857" strokeWidth="1.4" strokeLinejoin="round" />
        <rect x="55" y="157" width="155" height="28" rx="14" fill="#F0EFEE" />
        <circle cx="68" cy="170" r="4.2" fill="none" stroke="#898381" strokeWidth="1.4" />
        <path d="m71 173 3 3" stroke="#898381" strokeWidth="1.4" />
        <text x="81" y="173" fill="#797473" fontSize="8" fontFamily="Arial, sans-serif">Search dishes, drinks…</text>
        <rect x="55" y="194" width="39" height="21" rx="10.5" fill="#C90008" />
        <text x="67" y="208" fill="#FFFFFF" fontSize="8" fontWeight="700" fontFamily="Arial, sans-serif">ALL</text>
        <rect x="99" y="194" width="61" height="21" rx="10.5" fill="#FFFFFF" stroke="#E7E2E0" />
        <text x="108" y="208" fill="#5C5755" fontSize="7" fontFamily="Arial, sans-serif">Main course</text>
        <rect x="165" y="194" width="45" height="21" rx="10.5" fill="#FFFFFF" stroke="#E7E2E0" />
        <text x="174" y="208" fill="#5C5755" fontSize="7" fontFamily="Arial, sans-serif">Drinks</text>
        <rect x="54" y="226" width="157" height="47" rx="12" fill="#FFFFFF" stroke="#EFEBE9" />
        <rect x="63" y="240" width="8" height="8" rx="2" fill="none" stroke="#D8675B" />
        <text x="79" y="245" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">Shawarma</text>
        <text x="79" y="260" fill="#7F7774" fontSize="7" fontFamily="Arial, sans-serif">MAIN COURSE</text>
        <text x="164" y="246" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">₹230</text>
        <rect x="159" y="251" width="43" height="16" rx="8" fill="#C90008" />
        <text x="169" y="262" fill="#FFFFFF" fontSize="6.5" fontWeight="700" fontFamily="Arial, sans-serif">ADD +</text>
        <rect x="54" y="280" width="157" height="47" rx="12" fill="#FFFFFF" stroke="#EFEBE9" />
        <rect x="63" y="294" width="8" height="8" rx="2" fill="none" stroke="#45A681" />
        <text x="79" y="299" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">Truffle Riosto</text>
        <text x="79" y="314" fill="#7F7774" fontSize="7" fontFamily="Arial, sans-serif">ICE CREAMS</text>
        <text x="164" y="300" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">₹65</text>
        <rect x="159" y="305" width="43" height="16" rx="8" fill="#C90008" />
        <text x="169" y="316" fill="#FFFFFF" fontSize="6.5" fontWeight="700" fontFamily="Arial, sans-serif">ADD +</text>
        <rect x="54" y="334" width="157" height="45" rx="12" fill="#FFFFFF" stroke="#EFEBE9" />
        <rect x="63" y="348" width="8" height="8" rx="2" fill="none" stroke="#45A681" />
        <text x="79" y="353" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">Cold coffee</text>
        <text x="79" y="368" fill="#7F7774" fontSize="7" fontFamily="Arial, sans-serif">DRINKS</text>
        <text x="164" y="354" fill="#242120" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">₹120</text>
        <rect x="159" y="359" width="43" height="16" rx="8" fill="#C90008" />
        <text x="169" y="370" fill="#FFFFFF" fontSize="6.5" fontWeight="700" fontFamily="Arial, sans-serif">ADD +</text>
        <rect x="55" y="386" width="155" height="27" rx="13.5" fill="#C90008" />
        <text x="105" y="403" fill="#FFFFFF" fontSize="8" fontWeight="700" fontFamily="Arial, sans-serif">Add to order</text>
      </g>
      <text x="53" y="457" fill="#6F6662" fontSize="9" fontWeight="700" letterSpacing="1.1" fontFamily="Arial, sans-serif">GUEST MENU</text>

      {/* TableTapy floor plan */}
      <g filter="url(#flow-shadow)">
        <rect x="264" y="105" width="307" height="225" rx="17" fill="#252426" />
        <rect x="271" y="112" width="293" height="211" rx="12" fill="#FAFAFA" />
        <rect x="272" y="113" width="291" height="31" rx="11" fill="#FFFFFF" />
        <image href="/logo-header.png" x="289" y="122" width="75" height="16" preserveAspectRatio="xMidYMid meet" />
        <path d="M272 144h291" stroke="#E6E5E4" />
        <text x="288" y="164" fill="#202020" fontSize="9" fontWeight="700" fontFamily="Arial, sans-serif">Main Floor Dining Hall</text>
        <text x="288" y="177" fill="#6B7280" fontSize="7" fontFamily="Arial, sans-serif">8 tables active</text>
        <rect x="455" y="152" width="43" height="19" rx="6" fill="#252426" />
        <text x="465" y="164" fill="#FFFFFF" fontSize="6.5" fontFamily="Arial, sans-serif">All zones</text>
        <rect x="502" y="152" width="49" height="19" rx="6" fill="#FFFFFF" stroke="#E1E1E1" />
        <text x="508" y="164" fill="#4B4B4B" fontSize="6" fontFamily="Arial, sans-serif">Main hall</text>
        <g fontFamily="Arial, sans-serif">
          <rect x="287" y="187" width="61" height="47" rx="9" fill="#EAF8F2" stroke="#59C9A1" />
          <text x="296" y="202" fill="#202020" fontSize="8" fontWeight="700">T-01</text><text x="296" y="219" fill="#00835C" fontSize="6.5">Vacant</text>
          <rect x="355" y="187" width="61" height="47" rx="9" fill="#EAF8F2" stroke="#59C9A1" />
          <text x="364" y="202" fill="#202020" fontSize="8" fontWeight="700">T-02</text><text x="364" y="219" fill="#00835C" fontSize="6.5">Vacant</text>
          <rect x="423" y="187" width="61" height="47" rx="9" fill="#FFF9E8" stroke="#E6BF54" />
          <text x="432" y="202" fill="#202020" fontSize="8" fontWeight="700">T-03</text><text x="432" y="219" fill="#AA6800" fontSize="6.5">Dining · 28m</text>
          <rect x="491" y="187" width="61" height="47" rx="9" fill="#FFF0EF" stroke="#E46254" strokeWidth="1.5" />
          <text x="500" y="202" fill="#202020" fontSize="8" fontWeight="700">T-04</text><text x="500" y="216" fill="#C84F45" fontSize="6">NEW QR ORDER</text><text x="500" y="226" fill="#C84F45" fontSize="6">3 items · ₹470</text>
          <rect x="287" y="243" width="61" height="47" rx="9" fill="#EAF8F2" stroke="#59C9A1" />
          <text x="296" y="258" fill="#202020" fontSize="8" fontWeight="700">T-05</text><text x="296" y="275" fill="#00835C" fontSize="6.5">Vacant</text>
          <rect x="355" y="243" width="61" height="47" rx="9" fill="#FFF0EF" stroke="#EF6775" />
          <text x="364" y="258" fill="#202020" fontSize="8" fontWeight="700">T-06</text><text x="364" y="275" fill="#C6374A" fontSize="6.5">Dining · ₹890</text>
          <rect x="423" y="243" width="61" height="47" rx="9" fill="#EAF8F2" stroke="#59C9A1" />
          <text x="432" y="258" fill="#202020" fontSize="8" fontWeight="700">T-07</text><text x="432" y="275" fill="#00835C" fontSize="6.5">Vacant</text>
          <rect x="491" y="243" width="61" height="47" rx="9" fill="#EAF8F2" stroke="#59C9A1" />
          <text x="500" y="258" fill="#202020" fontSize="8" fontWeight="700">T-08</text><text x="500" y="275" fill="#00835C" fontSize="6.5">Vacant</text>
        </g>
        <path d="M372 330v9h91v-9" fill="#D6D4D4" stroke="#B9B7B6" />
        <rect x="395" y="339" width="46" height="8" rx="4" fill="#C7C5C5" />
      </g>
      <text x="348" y="371" fill="#6F6662" fontSize="9" fontWeight="700" letterSpacing="1.1" fontFamily="Arial, sans-serif">LIVE FLOOR PLAN</text>

      {/* Thermal printer and kitchen ticket */}
      <g filter="url(#flow-shadow)">
        <path d="M605 236h84v106h-84z" fill="url(#flow-paper)" stroke="#E1DCDA" />
        <text x="617" y="253" fill="#373331" fontSize="7" fontWeight="700" fontFamily="Arial, sans-serif">KITCHEN TICKET</text>
        <path d="M616 261h61M616 266h54M616 271h58" stroke="#A8A09D" strokeWidth="1.3" />
        <text x="616" y="286" fill="#373331" fontSize="6.5" fontWeight="700" fontFamily="Arial, sans-serif">T-04 · ORDER 104</text>
        <path d="M616 293h61M616 298h54M616 303h59" stroke="#A8A09D" strokeWidth="1.3" />
        <text x="616" y="318" fill="#373331" fontSize="6.5" fontFamily="Arial, sans-serif">Biryani × 1 · Naan × 2</text>
        <rect x="582" y="309" width="129" height="75" rx="15" fill="#333234" />
        <rect x="596" y="326" width="101" height="33" rx="7" fill="#252426" />
        <rect x="610" y="329" width="73" height="4" rx="2" fill="#514F50" />
        <rect x="594" y="368" width="105" height="7" rx="3.5" fill="#1D1C1D" />
        <circle cx="693" cy="319" r="3" fill="#E46254" />
      </g>
      <text x="608" y="412" fill="#6F6662" fontSize="9" fontWeight="700" letterSpacing="1.1" fontFamily="Arial, sans-serif">KITCHEN TICKET</text>
    </svg>
  );
}
