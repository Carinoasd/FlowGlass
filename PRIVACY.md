# 流璃 FlowGlass 隱私權政策 / Privacy Policy

最後更新 / Last updated: 2026-12-01(v2.0.0)

## 中文

流璃 FlowGlass 不蒐集、不傳送給開發者、不出售任何使用者個人資料。

- **本機儲存**:所有設定、捷徑、筆記、搜尋紀錄、番茄鐘狀態與桌布,全部儲存在你裝置本機的瀏覽器儲存空間(localStorage 與 IndexedDB),不會上傳到任何伺服器。多分頁同步也只在同一台電腦的瀏覽器內進行。
- **搜尋**:搜尋歷史建議完全在本機運作。只有在你送出搜尋時,關鍵字才會帶往你所選擇的搜尋引擎或 AI 服務(如 Google、Bing、Perplexity、ChatGPT);選擇 Gemini 時,問題會先複製到你的剪貼簿再開啟 Gemini。輸入網址時會直接前往該網址。
- **Google 智慧鏡頭與語音搜尋**(選用,預設關閉):智慧鏡頭按鈕只是開啟 lens.google.com 的連結。語音搜尋使用瀏覽器內建的語音辨識,僅在你按下麥克風時啟動;依瀏覽器實作,錄音可能由瀏覽器廠商(例如 Google)的語音服務處理,本擴充功能本身不會接收或儲存任何錄音。
- **天氣**(選用,預設關閉):開啟後,擴充功能會將座標(或你輸入的城市名稱)傳送至 Open-Meteo(open-meteo.com)以取得天氣資訊。
  - 城市留空時才會讀取所在位置。擴充功能宣告了 `geolocation` 權限,因此 Chrome 不會再逐次詢問;位置只在天氣開啟時讀取。
  - 座標會四捨五入到小數點後兩位(約 1 公里)後才送出,並儲存在本機設定中以便下次使用;最多每 6 小時重新定位一次,也可隨時按「重新定位」。
  - 開發者不會收到這些資料。
- **捷徑圖示**:透過 Chrome 本機的網站圖示快取(`favicon` 權限)顯示,不會向外部網站請求圖示;自訂圖片圖示也只存在本機。
- **匯出**:「匯出外觀與版面」不包含座標、城市、名字、筆記與搜尋紀錄;「完整備份」包含全部資料,檔案只會存到你指定的位置。
- 本擴充功能不含任何分析、追蹤或廣告程式碼。

## English

FlowGlass does not collect, transmit to the developer, or sell any personal data.

- **Local storage**: all settings, shortcuts, notes, search history, timer state and wallpapers are stored locally in your browser (localStorage and IndexedDB). Nothing is uploaded to any server. Syncing between open tabs happens entirely inside your browser on the same computer.
- **Search**: history suggestions work entirely on-device. Your query is only sent to the search engine or AI service you choose (e.g. Google, Bing, Perplexity, ChatGPT) when you submit it; when Gemini is selected, the question is copied to your clipboard before Gemini opens. Typing an address takes you straight to that address.
- **Google Lens and voice search** (optional, off by default): the Lens button is a plain link to lens.google.com. Voice search uses the browser's built-in speech recognition and only starts when you press the microphone; depending on the browser, audio may be processed by the browser vendor's speech service (for example Google). The extension itself never receives or stores any recording.
- **Weather** (optional, off by default): when enabled, your coordinates (or a city name you enter) are sent to Open-Meteo (open-meteo.com) to fetch the forecast.
  - Your location is only read when the city field is left blank. Because the extension declares the `geolocation` permission, Chrome does not ask each time; the position is only read while weather is on.
  - Coordinates are rounded to two decimal places (about 1 km) before being sent, and kept in your local settings for reuse; the location is refreshed at most every 6 hours, or whenever you press "Locate again".
  - The developer never receives this data.
- **Shortcut icons** come from Chrome's local favicon cache (the `favicon` permission); no external icon requests are made. Custom image icons are stored locally only.
- **Export**: "Export look & layout" excludes coordinates, city, name, notes and search history. "Full backup" includes everything and is only saved where you choose.
- This extension contains no analytics, tracking, or advertising code.

## 聯絡 / Contact

qwe296280@gmail.com
