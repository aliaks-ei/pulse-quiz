export const plMarketingMessages = {
  homeView: {
    title: "Quiz dla rodziny i przyjaciół",
    body: "Pytania widać na telewizorze lub laptopie. Każdy odpowiada na swoim telefonie.",
    playTitle: "Chcę grać",
    playBody: "Ktoś dał Ci kod gry albo link.",
    playCta: "Dołącz do gry",
    hostTitle: "Chcę poprowadzić grę",
    hostBody: "Napisz własne pytania i pokaż je na telewizorze.",
    hostCta: "Utwórz quiz",
    hostCtaSignedIn: "Otwórz moje quizy",
    howTitle: "Jak wygląda gra",
    step1Title: "Rozpocznij grę",
    step1Body: "Prowadzący otwiera grę i pokazuje kod na telewizorze.",
    step2Title: "Dołącz na telefonie",
    step2Body: "Wpisz kod gry i swoje imię.",
    step3Title: "Odpowiedz na pytania",
    step3Body: "Odpowiadaj na telefonie. Telewizor pokaże zwycięzcę.",
  },
  authView: {
    title: "Zaloguj się, aby tworzyć quizy",
    body: "Gracze nie muszą się logować. Potrzebują tylko kodu gry.",
    emailLabel: "Twój adres e-mail",
    emailHint: "Na przykład: name{'@'}gmail.com",
    sendEmailLink: "Wyślij mi kod",
    sendingLink: "Wysyłamy...",
    noPassword: "Wyślemy Ci kod e-mailem. Hasło nie jest potrzebne.",
    or: "lub",
    continueWithGoogle: "Zaloguj się przez Google",
    openingGoogle: "Otwieramy Google...",
    checkTitle: "Sprawdź pocztę",
    checkBody:
      "Wysłaliśmy kod na adres {email}. Wiadomość możesz otworzyć na dowolnym telefonie lub komputerze.",
    codeLabel: "Wpisz kod z wiadomości",
    signIn: "Zaloguj się",
    signingIn: "Logujemy...",
    spamHint:
      "Wiadomość może przyjść po minucie. Jeśli jej nie widzisz, zajrzyj do folderu „Spam”. Nadawca to Pulse Quiz.",
    linkAlternative:
      "W wiadomości jest też przycisk logowania. Przycisk działa tylko na tym komputerze.",
    sendAgain: "Wyślij nowy kod",
    useDifferentEmail: "Użyj innego adresu",
    codeError:
      "Ten kod nie zadziałał. Sprawdź wiadomość i wpisz kod jeszcze raz albo poproś o nowy.",
    sendLinkError:
      "Nie udało się wysłać wiadomości. Sprawdź adres i spróbuj ponownie.",
    googleError: "Logowanie przez Google nie ruszyło. Spróbuj ponownie.",
  },
  authCallbackView: {
    kicker: "Logujemy",
    pendingTitle: "Logujemy...",
    errorTitle: "Nie udało się zalogować",
    pendingBody: "To potrwa kilka sekund.",
    fallbackError: "Link do logowania nie zadziałał. Wróć i poproś o nowy kod.",
  },
  joinLandingView: {
    title: "Wpisz kod gry",
    body: "Kod jest na ekranie telewizora. Ma 8 liter i cyfr.",
    codeLabel: "Kod gry",
    invalidCode:
      "Nie ma gry z kodem {code}. Sprawdź kod na telewizorze i spróbuj ponownie. Gra mogła się też już skończyć.",
    continueToRoom: "Dalej",
    openingRoom: "Sprawdzamy kod...",
    qrHint:
      "Możesz też skierować aparat telefonu na kwadratowy kod na telewizorze. Otworzy on tę stronę.",
  },
  joinView: {
    title: "Jak masz na imię?",
    joiningQuiz: "Dołączasz do gry „{title}”.",
    nameLabel: "Twoje imię",
    nameHint: "Inni gracze zobaczą to imię na telewizorze.",
    avatarTitle: "Wybierz obrazek",
    ownPhoto: "Moje zdjęcie",
    welcomeBackName: "Witaj ponownie, {name}. Możesz grać dalej.",
    joining: "Dołączamy...",
    rejoinRoom: "Wróć do gry",
    joinRoom: "Dołącz do gry",
    newPlayersLocked:
      "Gra już się zaczęła. Nowi gracze nie mogą teraz dołączyć.",
    openRoomError:
      "Nie udało się otworzyć gry. Sprawdź internet i spróbuj ponownie.",
    joinRoomError:
      "Nie udało się dodać Cię do gry. Sprawdź internet i spróbuj ponownie.",
    guestName: "Gość",
    unavailableTitle: "Nie znaleziono tej gry",
    unavailableBody:
      "Kod {code} jest błędny albo gra się skończyła. Sprawdź kod na telewizorze i spróbuj ponownie.",
    tryAnotherCode: "Wpisz kod jeszcze raz",
  },
  lobbyView: {
    waitingRoom: "Czekamy na graczy",
    joinTitle: "Dołącz do gry na telefonie",
    stepWebsite: "Otwórz tę stronę:",
    stepCode: "Wpisz ten kod:",
    qrHint: "Albo skieruj aparat telefonu na ten kwadratowy kod.",
    qrAlt: "Kwadratowy kod, który otwiera grę",
    playersHere: "Liczba graczy: {count}",
    noPlayers:
      "Nie ma jeszcze graczy. Ich imiona pojawią się tutaj, gdy dołączą.",
    away: "(poza grą)",
    whenReady: "Gdy wszyscy są gotowi:",
    youAreIn: "Jesteś w grze, {name}!",
    youAreInNoName: "Jesteś w grze!",
    waitBody: "Poczekaj na start gry. Nie zamykaj tej strony.",
    watchTv: "Pytania pojawią się na telewizorze i na tym telefonie.",
  },
  sessionUnavailableView: {
    badge: "Nie znaleziono gry",
    title: "Nie możemy otworzyć tej gry",
    body: "Otwórz link jeszcze raz albo wróć na stronę główną.",
    kicker: "Co się stało",
    fallbackReason:
      "Gra się skończyła albo została rozpoczęta w innej przeglądarce.",
    openRoomError: "Nie udało się otworzyć gry.",
  },
  notFoundView: {
    badge: "Nie znaleziono strony",
    title: "Nie ma takiej strony",
    body: "Adres może być błędny. Możesz zacząć od nowa tutaj.",
    joinAction: "Dołącz do gry",
    panelKicker: "Co możesz zrobić",
    libraryTitle: "Prowadzisz grę?",
    libraryBody:
      "Wejdź na stronę główną i zaloguj się, aby zobaczyć swoje quizy.",
    roomTitle: "Chcesz dołączyć do gry?",
    roomBody:
      "Wpisz kod z telewizora albo otwórz link z zaproszeniem jeszcze raz.",
  },
} as const
