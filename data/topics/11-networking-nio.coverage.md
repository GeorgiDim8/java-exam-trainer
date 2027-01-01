# Покритие: 11. Мрежово програмиране (част II): сокети и NIO

Лекция: `lectures/slides (10).md` (58 слайда). 40 въпроса.
ServerSocket, Socket и TCP връзка: 7 · Блокиращ сървър: поведение и архитектура: 6 · NIO буфери: 7 · NIO канали: 5 · Selector и SelectionKey: 6 · IO срещу NIO и архитектура: 5 · Задачи за писане на код (без IDE, на лист): 4

Генерирано автоматично от lecture_ref на въпросите. Код въпросите са проверени с javac/java 21 (мрежовите само на localhost; виж verified в JSON). Изображенията от слайдовете не бяха приложени към файла; покрити са по заглавие и контекст.

| Слайд | Заглавие | Въпроси | Бележка |
|---|---|---|---|
| 1 | Мрежово програмиране с Java (част II) | — | Заглавен слайд |
| 2 | Предната лекция говорихме за: | — | Преговор — покрит в тема 10 |
| 3 | Днес ще разгледаме: | — | Съдържание на лекцията |
| 4 | Клиент-сървър имплементация със сокети | q01 | Заглавен слайд на раздел |
| 5 | `java.net.ServerSocket` | q01, q02, q03, q04, q05, q13, q37 |  |
| 6 | `java.net.Socket` | q01, q02, q03, q04, q05, q37, q40 |  |
| 7 | Сокети (Sockets) | q01 |  |
| 8 | TCP: Three-Way Handshake | q06 |  |
| 9 | TCP: Full-Duplex комуникация | q04, q07, q09, q13, q38, q40 |  |
| 10 | java.net \| TCP комуникация | q01, q04, q05, q08, q10, q37 |  |
| 11 | java.net: blocking мрежова комуникация | q05, q08, q09, q13 |  |
| 12 | java.net \| Клиент-сървър архитектура | q10, q11, q40 |  |
| 13 | java.net \| Архитектура | q10, q11, q34, q37 |  |
| 14 | java.net \| Архитектура | q11, q40 |  |
| 15 | java.net \| Архитектура | q11, q40 |  |
| 16 | java.net \| Предимства и недостатъци | q08, q09, q11, q12, q13, q32, q34, q37, q38 |  |
| 17 | Мрежово програмиране с Non-blocking I/O (NIO) | q21, q32, q35 |  |
| 18 | Относителна скорост на основните операции в една компютърна система | q18 |  |
| 19 | java.nio \| Основни обекти | q14, q21, q26, q35 |  |
| 20 | java.nio \| Буфери | q14, q19, q20, q25, q38 |  |
| 21 | java.nio.Buffer | q14, q15, q16, q17 |  |
| 22 | java.nio.Buffer | q14, q15, q17 |  |
| 23 | java.nio.Buffer | q15, q16, q19, q20 |  |
| 24 | java.nio.ByteBuffer | q15, q16, q17, q19 |  |
| 25 | java.nio \| Как работи буферът | q15, q19 |  |
| 26 | java.nio \| Индиректни и директни буфери | q18, q36 |  |
| 27 | java.nio \| Индиректни и директни буфери | q18, q36 |  |
| 28 | Java I/O performance | q18 |  |
| 29 | Канали (Channels) | q21, q25 |  |
| 30 | java.nio.channels.ServerSocketChannel | q21, q22, q25, q39 |  |
| 31 | java.nio.channels.SocketChannel | q21, q22, q25, q38 |  |
| 32 | Selector и SelectionKey | q26, q35, q36, q39 |  |
| 33 | Selector и SelectionKey | q26, q30, q39 |  |
| 34 | java.nio.channels.Selector | q26, q36, q39 |  |
| 35 | java.nio.channels.SelectionKey | q27, q28 |  |
| 36 | java.nio.channels.ServerSocketChannel | q22, q23, q29, q39 |  |
| 37 | java.nio \| SocketChannel \| Регистрация | q27, q28, q31, q36, q39 |  |
| 38 | java.nio \| SocketChannel \| Регистрация | q27, q28, q31 |  |
| 39 | java.nio \| SocketChannel \| Notification | q29, q30, q39 |  |
| 40 | java.nio \| SocketChannel \| Notification \| Четене | q22, q29, q31, q39 |  |
| 41 | java.nio \| SocketChannel \| Запис | q20, q24 |  |
| 42 | java.nio \| Изпращане на данни | q24 |  |
| 43 | java.nio \| Изпращане на данни | q24 |  |
| 44 | java.nio \| Изпращане на данни | q24 |  |
| 45 | java.nio \| Изпращане на данни | q24 |  |
| 46 | java.nio \| Получаване на данни | q24 |  |
| 47 | java.nio \| Получаване на данни | q24 |  |
| 48 | java.nio \| Получаване на данни | q24 |  |
| 49 | java.nio \| Получаване на данни | q24 |  |
| 50 | java.nio \| Архитектура | q23, q26, q32, q33, q35, q39 |  |
| 51 | java.nio \| Архитектура | q33 |  |
| 52 | java.nio \| Архитектура | q33 |  |
| 53 | java.nio \| Архитектура | q33 |  |
| 54 | java.nio \| Архитектура | q33, q34 |  |
| 55 | IO vs. NIO | q32, q34, q35 |  |
| 56 | Production-ready NIO сървър архитектура | q33 |  |
| 57 | Полезни четива | — | Полезни четива |
| 58 | Въпроси? | — | Въпроси / линкове |
