
import React, { useEffect, useRef, useState } from "react";
import { createClient } from "@supabase/supabase-js";
import { io } from "socket.io-client";
import {
  Globe2, Video, MessageCircle, Users, Settings, Search, ShieldCheck,
  Mic, MicOff, VideoOff, SkipForward, LogOut, Send, UserPlus, Phone,
  X, Check, Flag, Copy, Sparkles, Menu, Bell
} from "lucide-react";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const signalUrl = import.meta.env.VITE_SIGNALING_URL || "http://localhost:4000";
const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY;

const supabase = supabaseUrl && supabaseKey
  ? createClient(supabaseUrl, supabaseKey)
  : null;

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");

  const rawData = window.atob(base64);
  return Uint8Array.from(rawData, char => char.charCodeAt(0));
}

const countries = [
  "Japan", "India", "United States", "United Kingdom", "Canada",
  "Brazil", "Germany", "France", "South Korea", "Australia", "Worldwide"
];

const blankProfile = {
  username: "",
  display_name: "",
  gender: "Woman",
  country: "Japan"
};

export default function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(blankProfile);
  const [tab, setTab] = useState("discover");
  const [mode, setMode] = useState("video");
  const [gender, setGender] = useState("Women");
  const [country, setCountry] = useState("Japan");
  const [status, setStatus] = useState("Ready when you are");
  const [match, setMatch] = useState(null);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState("");
  const [friendId, setFriendId] = useState("");
  const [friends, setFriends] = useState([]);
  const [requests, setRequests] = useState([]);
  const [selectedFriend, setSelectedFriend] = useState(null);
  const [privateMessages, setPrivateMessages] = useState([]);
  const [privateDraft, setPrivateDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [incomingCall, setIncomingCall] = useState(null);
  const [friendCall, setFriendCall] = useState(null);
  const [friendCallMuted, setFriendCallMuted] = useState(false);
  const [friendCameraOff, setFriendCameraOff] = useState(false);

  // Push notification state
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationLoading, setNotificationLoading] = useState(false);

  const socketRef = useRef(null);
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const localStream = useRef(null);
  const peer = useRef(null);
  const pendingOffer = useRef(null);
  const chatEnd = useRef(null);
  const friendPeer = useRef(null);
  const friendLocalStream = useRef(null);
  const friendLocalVideo = useRef(null);
  const friendRemoteVideo = useRef(null);
  const friendRemoteAudio = useRef(null);
  const friendIceQueue = useRef([]);
  const friendCallTypeRef = useRef("video");
  const matchStateRef = useRef(null);
  const friendCallStateRef = useRef(null);
  const incomingCallStateRef = useRef(null);

  matchStateRef.current = match;
  friendCallStateRef.current = friendCall;
  incomingCallStateRef.current = incomingCall;

  // Restore the Friends tab when a notification opens WORLDCHAT
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    if (params.get("tab") === "friends") {
      setTab("friends");
    }
  }, []);

  // Authentication
  useEffect(() => {
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
    });

    const { data: listener } = supabase.auth.onAuthStateChange(
      (_event, next) => setSession(next)
    );

    return () => listener.subscription.unsubscribe();
  }, []);

  // Load profile and friends
  useEffect(() => {
    if (!session || !supabase) return;

    loadProfile();
    loadFriends();
    loadRequests();
  }, [session]);

  // Check whether push notifications are already enabled
  useEffect(() => {
    if (!session || !("serviceWorker" in navigator)) {
      setNotificationsEnabled(false);
      return;
    }

    let cancelled = false;

    async function checkNotificationStatus() {
      try {
        const registration = await navigator.serviceWorker.getRegistration("/");

        if (!registration) return;

        const subscription = await registration.pushManager.getSubscription();

        if (!cancelled) {
          setNotificationsEnabled(
            !!subscription &&
            Notification.permission === "granted"
          );
        }
      } catch (error) {
        console.error("Notification status check:", error);
      }
    }

    checkNotificationStatus();

    return () => {
      cancelled = true;
    };
  }, [session]);

  // Enable push notifications
  async function enableNotifications() {
    if (!session) {
      setNotice("Please sign in before enabling notifications.");
      return;
    }

    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setNotice("This browser does not support push notifications.");
      return;
    }

    if (!("Notification" in window)) {
      setNotice("Notifications are not supported by this browser.");
      return;
    }

    if (!VAPID_PUBLIC_KEY) {
      setNotice("Notification configuration is missing. Check Vercel environment variables.");
      return;
    }

    setNotificationLoading(true);

    try {
      const permission = await Notification.requestPermission();

      if (permission !== "granted") {
        setNotice("Notification permission was not granted.");
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      let subscription = await registration.pushManager.getSubscription();

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
        });
      }

      const response = await fetch(`${signalUrl}/push/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({ subscription })
      });

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(
          result.error || "Could not save your notification subscription."
        );
      }

      setNotificationsEnabled(true);
      setNotice("Notifications enabled! WORLDCHAT can now alert you about messages and calls.");
    } catch (error) {
      console.error("Enable notifications error:", error);
      setNotice(error.message || "Could not enable notifications.");
    } finally {
      setNotificationLoading(false);
    }
  }

  // Socket connection and calling
  useEffect(() => {
    if (!session || !supabase) return;

    const socket = io(signalUrl, { transports: ["websocket"] });
    socketRef.current = socket;

    socket.on("connect", () => {
      setNotice("Secure connection ready");
      socket.emit("register-user", { accessToken: session.access_token });
    });

    socket.on("user-registered", () => {
      setNotice("WORLDCHAT connected and ready for friend calls.");
    });

    socket.on("registration-error", message => {
      setNotice(message || "Could not register for friend calls.");
    });

    socket.on("connect_error", () => {
      setNotice("Matching server unavailable — start the server to chat.");
    });

    socket.on("match-found", async payload => {
      setMatch(payload);
      setStatus("Partner found");
      setMessages([]);
      if (mode === "video") await prepareVideo(payload.initiator);
    });

    socket.on("peer-left", () => {
      closePeer();
      setMatch(null);
      setStatus("Your partner left");
      setMessages([]);
    });

    socket.on("chat-message", msg => {
      setMessages(old => [...old, msg]);
    });

    socket.on("webrtc-offer", async ({ offer }) => {
      try {
        await prepareVideo(false);

        if (peer.current) {
          await peer.current.setRemoteDescription(
            new RTCSessionDescription(offer)
          );

          const answer = await peer.current.createAnswer();
          await peer.current.setLocalDescription(answer);
          socket.emit("webrtc-answer", { answer });
        }
      } catch (error) {
        setNotice("Could not connect random video chat.");
      }
    });

    socket.on("webrtc-answer", async ({ answer }) => {
      try {
        if (peer.current) {
          await peer.current.setRemoteDescription(
            new RTCSessionDescription(answer)
          );
        }
      } catch {}
    });

    socket.on("webrtc-ice", async ({ candidate }) => {
      try {
        if (peer.current && candidate) {
          await peer.current.addIceCandidate(
            new RTCIceCandidate(candidate)
          );
        }
      } catch {}
    });

    socket.on("incoming-friend-call", payload => {
      if (
        friendCallStateRef.current ||
        incomingCallStateRef.current ||
        matchStateRef.current
      ) {
        socket.emit("friend-call-decline", {
          fromUserId: payload.fromUserId
        });
        return;
      }

      setIncomingCall(payload);
      setNotice(
        payload.callType === "audio"
          ? "Incoming voice call!"
          : "Incoming video call!"
      );
    });

    socket.on("friend-call-ringing", ({ callType }) => {
      setFriendCall(old =>
        old ? { ...old, status: "Ringing…", callType } : old
      );
    });

    socket.on("friend-call-accepted", async () => {
      try {
        if (!friendLocalStream.current) {
          friendLocalStream.current =
            await navigator.mediaDevices.getUserMedia({
              audio: true,
              video: friendCallTypeRef.current === "video"
            });
        }

        const pc = createFriendPeer();
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("friend-webrtc-offer", { offer });

        setFriendCall(old =>
          old ? { ...old, status: "Connecting…" } : old
        );
      } catch (error) {
        setNotice(
          error.name === "NotAllowedError"
            ? "Allow microphone and camera access to call."
            : "Could not start the call."
        );

        socket.emit("friend-call-end");
        cleanupFriendCall(false);
      }
    });

    socket.on("friend-webrtc-offer", async ({ offer }) => {
      try {
        if (!friendPeer.current || !friendLocalStream.current) return;

        await friendPeer.current.setRemoteDescription(
          new RTCSessionDescription(offer)
        );

        for (const candidate of friendIceQueue.current) {
          await friendPeer.current.addIceCandidate(candidate);
        }

        friendIceQueue.current = [];

        const answer = await friendPeer.current.createAnswer();
        await friendPeer.current.setLocalDescription(answer);
        socket.emit("friend-webrtc-answer", { answer });

        setFriendCall(old =>
          old ? { ...old, status: "Connected" } : old
        );
      } catch (error) {
        setNotice("Could not answer the friend call.");
        socket.emit("friend-call-end");
        cleanupFriendCall(false);
      }
    });

    socket.on("friend-webrtc-answer", async ({ answer }) => {
      try {
        if (friendPeer.current) {
          await friendPeer.current.setRemoteDescription(
            new RTCSessionDescription(answer)
          );

          for (const candidate of friendIceQueue.current) {
            await friendPeer.current.addIceCandidate(candidate);
          }

          friendIceQueue.current = [];

          setFriendCall(old =>
            old ? { ...old, status: "Connected" } : old
          );
        }
      } catch {}
    });

    socket.on("friend-webrtc-ice", async ({ candidate }) => {
      if (!candidate) return;

      try {
        const ice = new RTCIceCandidate(candidate);

        if (friendPeer.current?.remoteDescription) {
          await friendPeer.current.addIceCandidate(ice);
        } else {
          friendIceQueue.current.push(ice);
        }
      } catch {}
    });

    socket.on("friend-call-declined", () => {
      setNotice("Your friend declined the call.");
      cleanupFriendCall(false);
    });

    socket.on("friend-call-ended", () => {
      setNotice("Friend call ended.");
      cleanupFriendCall(false);
    });

    socket.on("friend-call-error", message => {
      setNotice(message || "Friend call could not be started.");
      cleanupFriendCall(false);
    });

    return () => {
      socket.disconnect();

      if (socketRef.current === socket) {
        socketRef.current = null;
      }

      closePeer();
      cleanupFriendCall(false);
    };
  }, [session, mode]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (friendCall && friendLocalStream.current && friendLocalVideo.current) {
      friendLocalVideo.current.srcObject = friendLocalStream.current;
    }
  }, [friendCall]);

  // Private message realtime updates
  useEffect(() => {
    if (!session || !selectedFriend || !supabase) return;

    const channel = supabase
      .channel(`private-messages-${session.user.id}-${selectedFriend.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "private_messages",
          filter: `sender_id=eq.${selectedFriend.id}`
        },
        payload => {
          setPrivateMessages(old => {
            if (old.some(message => message.id === payload.new.id)) {
              return old;
            }

            return [...old, payload.new];
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [session, selectedFriend]);

  async function loadProfile() {
    const { data } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .maybeSingle();

    if (data) {
      setProfile(data);
      if (data.username) {
        setNotice(`Welcome back, @${data.username}`);
      }
    } else {
      const suggested = (session.user.email || "traveler")
        .split("@")[0]
        .replace(/[^a-z0-9_]/gi, "")
        .slice(0, 18) || "traveler";

      setProfile({
        ...blankProfile,
        username: suggested,
        display_name:
          session.user.user_metadata?.full_name || suggested
      });
    }
  }

  async function saveProfile(e) {
    e?.preventDefault();

    if (!supabase || !session) return;

    const clean = profile.username
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, "")
      .slice(0, 20);

    if (clean.length < 3) {
      return setNotice("Username must be at least 3 characters.");
    }

    const { error } = await supabase
      .from("profiles")
      .upsert({
        id: session.user.id,
        ...profile,
        username: clean,
        updated_at: new Date().toISOString()
      });

    setNotice(error ? error.message : "Profile saved.");

    if (!error) {
      setProfile(p => ({ ...p, username: clean }));
    }
  }

  async function signIn() {
    if (!supabase) {
      return setNotice("Add your Supabase keys to web/.env before signing in.");
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin }
    });

    if (error) setNotice(error.message);
  }

  async function signOut() {
    await supabase?.auth.signOut();
    setSession(null);
    setMatch(null);
    setNotificationsEnabled(false);
  }

  function closePeer() {
    if (peer.current) {
      peer.current.ontrack = null;
      peer.current.close();
      peer.current = null;
    }

    if (localStream.current) {
      localStream.current.getTracks().forEach(t => t.stop());
      localStream.current = null;
    }

    if (localVideo.current) localVideo.current.srcObject = null;
    if (remoteVideo.current) remoteVideo.current.srcObject = null;
  }

  async function prepareVideo(initiator) {
    try {
      if (!localStream.current) {
        localStream.current =
          await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: true
          });
      }

      if (localVideo.current) {
        localVideo.current.srcObject = localStream.current;
      }

      if (!peer.current) {
        const pc = new RTCPeerConnection({
          iceServers: [
            { urls: "stun:stun.l.google.com:19302" }
          ]
        });

        peer.current = pc;

        localStream.current.getTracks().forEach(track => {
          pc.addTrack(track, localStream.current);
        });

        pc.ontrack = event => {
          if (remoteVideo.current) {
            remoteVideo.current.srcObject = event.streams[0];
          }
        };

        pc.onicecandidate = event => {
          if (event.candidate) {
            socketRef.current?.emit("webrtc-ice", {
              candidate: event.candidate
            });
          }
        };
      }

      if (initiator) {
        const offer = await peer.current.createOffer();
        await peer.current.setLocalDescription(offer);
        socketRef.current?.emit("webrtc-offer", { offer });
      } else if (pendingOffer.current) {
        await peer.current.setRemoteDescription(
          new RTCSessionDescription(pendingOffer.current)
        );

        const answer = await peer.current.createAnswer();
        await peer.current.setLocalDescription(answer);
        socketRef.current?.emit("webrtc-answer", { answer });
        pendingOffer.current = null;
      }
    } catch (err) {
      setNotice(
        err.name === "NotAllowedError"
          ? "Allow camera and microphone access to use video."
          : "Video setup failed. Check your camera and microphone."
      );
    }
  }

  function startMatching() {
    if (!socketRef.current?.connected) {
      return setNotice(
        "Matching server is not connected. Start the server and try again."
      );
    }

    closePeer();
    setMatch(null);
    setMessages([]);
    setStatus("Finding someone…");

    socketRef.current.emit("join-queue", {
      gender,
      country,
      mode,
      userGender: profile.gender,
      userCountry: profile.country
    });
  }

  function nextMatch() {
    socketRef.current?.emit("leave-match");
    closePeer();
    setMatch(null);
    setMessages([]);
    setStatus("Finding someone new…");
    socketRef.current?.emit("join-queue", { gender, country, mode });
  }

  function stopMatching() {
    socketRef.current?.emit("leave-queue");
    socketRef.current?.emit("leave-match");
    closePeer();
    setMatch(null);
    setStatus("Ready when you are");
  }

  function sendMessage(e) {
    e?.preventDefault();

    const body = draft.trim();
    if (!body || !match) return;

    socketRef.current?.emit("chat-message", { text: body });
    setDraft("");
  }

  function createFriendPeer() {
    if (friendPeer.current) return friendPeer.current;

    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" }
      ]
    });

    friendPeer.current = pc;

    friendLocalStream.current?.getTracks().forEach(track => {
      pc.addTrack(track, friendLocalStream.current);
    });

    if (friendLocalVideo.current && friendLocalStream.current) {
      friendLocalVideo.current.srcObject = friendLocalStream.current;
    }

    pc.ontrack = event => {
      const stream = event.streams[0];

      if (friendRemoteVideo.current) {
        friendRemoteVideo.current.srcObject = stream;
      }

      if (friendRemoteAudio.current) {
        friendRemoteAudio.current.srcObject = stream;
      }
    };

    pc.onicecandidate = event => {
      if (event.candidate) {
        socketRef.current?.emit("friend-webrtc-ice", {
          candidate: event.candidate
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        setFriendCall(old =>
          old ? { ...old, status: "Connected" } : old
        );
      } else if (
        ["failed", "disconnected"].includes(pc.connectionState)
      ) {
        setNotice("Call connection interrupted. You may need to call again.");
      }
    };

    return pc;
  }

  async function startFriendCall(friend, callType) {
    if (!socketRef.current?.connected) {
      setNotice("WORLDCHAT calling server is not connected.");
      return;
    }

    if (match) {
      setNotice("Please end your random chat before calling a friend.");
      return;
    }

    if (friendCall || incomingCall) return;

    friendCallTypeRef.current = callType;

    setFriendCall({
      peerId: friend.id,
      displayName: friend.display_name || friend.username || "Friend",
      callType,
      status: "Calling…"
    });

    socketRef.current.emit("friend-call-request", {
      toUserId: friend.id,
      callType
    });
  }

  async function acceptFriendCall() {
    if (!incomingCall || !socketRef.current?.connected) return;

    const call = incomingCall;

    try {
      friendCallTypeRef.current = call.callType;

      friendLocalStream.current =
        await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: call.callType === "video"
        });

      if (friendLocalVideo.current) {
        friendLocalVideo.current.srcObject = friendLocalStream.current;
      }

      createFriendPeer();

      setFriendCall({
        peerId: call.fromUserId,
        displayName: "WORLDCHAT friend",
        callType: call.callType,
        status: "Connecting…"
      });

      setIncomingCall(null);

      socketRef.current.emit("friend-call-accept", {
        fromUserId: call.fromUserId
      });
    } catch (error) {
      setNotice(
        error.name === "NotAllowedError"
          ? "Allow microphone and camera access to answer."
          : "Could not access your microphone or camera."
      );

      socketRef.current.emit("friend-call-decline", {
        fromUserId: call.fromUserId
      });

      setIncomingCall(null);
      cleanupFriendCall(false);
    }
  }

  function declineFriendCall() {
    if (incomingCall) {
      socketRef.current?.emit("friend-call-decline", {
        fromUserId: incomingCall.fromUserId
      });
    }

    setIncomingCall(null);
  }

  function cleanupFriendCall(notifyServer = false) {
    if (notifyServer) {
      socketRef.current?.emit("friend-call-end");
    }

    if (friendPeer.current) {
      friendPeer.current.ontrack = null;
      friendPeer.current.onicecandidate = null;
      friendPeer.current.close();
      friendPeer.current = null;
    }

    if (friendLocalStream.current) {
      friendLocalStream.current.getTracks().forEach(track => track.stop());
      friendLocalStream.current = null;
    }

    if (friendLocalVideo.current) {
      friendLocalVideo.current.srcObject = null;
    }

    if (friendRemoteVideo.current) {
      friendRemoteVideo.current.srcObject = null;
    }

    if (friendRemoteAudio.current) {
      friendRemoteAudio.current.srcObject = null;
    }

    friendIceQueue.current = [];
    setFriendCall(null);
    setFriendCallMuted(false);
    setFriendCameraOff(false);
  }

  function endFriendCall() {
    cleanupFriendCall(true);
  }

  async function loadFriends() {
    const { data } = await supabase
      .from("friendships")
      .select(
        "id, requester, addressee, status, requester_profile:profiles!friendships_requester_fkey(id,username,display_name), addressee_profile:profiles!friendships_addressee_fkey(id,username,display_name)"
      )
      .or(
        `requester.eq.${session.user.id},addressee.eq.${session.user.id}`
      )
      .eq("status", "accepted");

    setFriends(data || []);
  }

  async function loadRequests() {
    const { data } = await supabase
      .from("friendships")
      .select(
        "id, requester, requester_profile:profiles!friendships_requester_fkey(username,display_name)"
      )
      .eq("addressee", session.user.id)
      .eq("status", "pending");

    setRequests(data || []);
  }

  async function openPrivateChat(friend) {
    const friendProfile =
      friend.requester === session.user.id
        ? friend.addressee_profile
        : friend.requester_profile;

    const friendUserId =
      friend.requester === session.user.id
        ? friend.addressee
        : friend.requester;

    setSelectedFriend({
      id: friendUserId,
      username: friendProfile.username,
      display_name: friendProfile.display_name
    });

    setPrivateMessages([]);

    const { data, error } = await supabase
      .from("private_messages")
      .select("*")
      .or(
        `and(sender_id.eq.${session.user.id},recipient_id.eq.${friendUserId}),and(sender_id.eq.${friendUserId},recipient_id.eq.${session.user.id})`
      )
      .order("created_at", { ascending: true });

    if (error) {
      setNotice("Could not load private messages: " + error.message);
      return;
    }

    setPrivateMessages(data || []);
  }

  // Send private message and notify the recipient
  async function sendPrivateMessage(e) {
    e?.preventDefault();

    const body = privateDraft.trim();

    if (!body || !selectedFriend || !session) return;

    const { data, error } = await supabase
      .from("private_messages")
      .insert({
        sender_id: session.user.id,
        recipient_id: selectedFriend.id,
        message: body
      })
      .select()
      .single();

    if (error) {
      setNotice("Message couldn't be sent: " + error.message);
      return;
    }

    setPrivateMessages(old => [...old, data]);
    setPrivateDraft("");

    // Send a background push notification to the recipient
    try {
      const response = await fetch(`${signalUrl}/push/message`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`
        },
        body: JSON.stringify({
          recipientId: selectedFriend.id
        })
      });

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        console.error(
          "Message notification failed:",
          result.error || response.status
        );
      }
    } catch (error) {
      console.error("Message notification failed:", error);
    }
  }

  async function addFriend() {
    const id = friendId.trim().replace(/^@/, "").toLowerCase();
    if (!id) return;

    const { data: person, error: findError } = await supabase
      .from("profiles")
      .select("id,username")
      .eq("username", id)
      .maybeSingle();

    if (findError || !person) {
      return setNotice("We couldn't find that username.");
    }

    if (person.id === session.user.id) {
      return setNotice("You can't add yourself.");
    }

    const { error } = await supabase
      .from("friendships")
      .insert({
        requester: session.user.id,
        addressee: person.id,
        status: "pending"
      });

    setNotice(
      error
        ? "Request could not be sent. It may already exist."
        : "Friend request sent!"
    );

    setFriendId("");
  }

  async function acceptRequest(id) {
    const { error } = await supabase
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", id);

    if (!error) {
      loadRequests();
      loadFriends();
    }
  }

  async function reportUser() {
    const reason = window.prompt(
      "Tell us what happened (do not include sensitive personal information):"
    );

    if (!reason || !match) return;

    await supabase.from("reports").insert({
      reporter: session.user.id,
      reported_user: match.userId,
      reason: reason.slice(0, 1000)
    });

    setNotice("Report submitted. Thank you for helping keep WORLDCHAT safer.");
    stopMatching();
  }

  const authenticated = !!session;
  const displayName =
    profile.display_name ||
    session?.user?.user_metadata?.full_name ||
    "Traveler";

  const initials = displayName.slice(0, 1).toUpperCase();

  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="#"
          onClick={e => {
            e.preventDefault();
            setTab("discover");
          }}
        >
          <span className="brand-mark"><Globe2 size={21} /></span>
          <span>WORLD<span className="brand-accent">CHAT</span></span>
        </a>

        <nav className={mobileMenu ? "nav-links open" : "nav-links"}>
          <button
            className={tab === "discover" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setTab("discover");
              setMobileMenu(false);
            }}
          >
            <Globe2 size={17} /> Discover
          </button>

          <button
            className={tab === "friends" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setTab("friends");
              setMobileMenu(false);
            }}
          >
            <Users size={17} /> Friends
          </button>

          <button
            className={tab === "profile" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setTab("profile");
              setMobileMenu(false);
            }}
          >
            <Settings size={17} /> Profile
          </button>
        </nav>

        <div className="top-actions">
          {authenticated && (
            <button
              className="button button-outline button-small"
              onClick={enableNotifications}
              disabled={notificationLoading || notificationsEnabled}
              title="Enable background notifications"
            >
              <Bell size={15} />
              {notificationLoading
                ? "Enabling..."
                : notificationsEnabled
                  ? "Notifications on ✓"
                  : "Enable Notifications"}
            </button>
          )}

          {authenticated ? (
            <>
              <div className="user-pill">
                <span className="avatar">{initials}</span>
                <span>{displayName}</span>
              </div>

              <button
                className="icon-button"
                title="Sign out"
                onClick={signOut}
              >
                <LogOut size={17} />
              </button>
            </>
          ) : (
            <button
              className="button button-dark button-small"
              onClick={signIn}
            >
              Sign in with Google
            </button>
          )}

          <button
            className="icon-button menu-toggle"
            onClick={() => setMobileMenu(!mobileMenu)}
          >
            <Menu size={20} />
          </button>
        </div>
      </header>

      <main className="main-content">
        <div className="welcome-row">
          <div>
            <div className="eyebrow">
              <Sparkles size={14} /> YOUR WORLD, ONE CONVERSATION AWAY
            </div>
            <h1>Meet someone <span>new.</span></h1>
            <p className="subheading">
              Real conversations with people around the world.
            </p>
          </div>

          <div className="online-chip">
            <span className="pulse-dot"></span> A place to connect
          </div>
        </div>

        {notice && (
          <div className="notice">
            <ShieldCheck size={16} />
            <span>{notice}</span>
            <button onClick={() => setNotice("")}>
              <X size={15} />
            </button>
          </div>
        )}

        {!authenticated ? (
          <section className="auth-card">
            <div className="auth-art">
              <div className="orbit orbit-one"></div>
              <div className="orbit orbit-two"></div>
              <div className="planet"><Globe2 size={64} /></div>
              <span className="float-tag tag-japan">🇯🇵 Japan</span>
              <span className="float-tag tag-world">✦ Worldwide</span>
            </div>

            <div className="auth-copy">
              <span className="eyebrow">WELCOME TO WORLDCHAT</span>
              <h2>Good conversations<br />start with hello.</h2>
              <p>
                Sign in to create your username, meet new people, and keep in
                touch with friends.
              </p>
              <button
                className="button button-dark google-button"
                onClick={signIn}
              >
                <span className="google-g">G</span> Continue with Google
              </button>
              <small>
                By continuing, you agree to follow our community guidelines
                and be 18 or older.
              </small>
            </div>
          </section>
        ) : tab === "discover" ? (
          <div className="discover-grid">
            <section className="matching-card">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">DISCOVER</span>
                  <h2>Find your next connection</h2>
                </div>
                <span className="free-tag">FREE TO USE</span>
              </div>

              <div className="preferences">
                <label>
                  WHO WOULD YOU LIKE TO MEET?
                  <select
                    value={gender}
                    onChange={e => setGender(e.target.value)}
                  >
                    <option>Women</option>
                    <option>Men</option>
                    <option>Everyone</option>
                  </select>
                </label>

                <label>
                  WHERE?
                  <select
                    value={country}
                    onChange={e => setCountry(e.target.value)}
                  >
                    {countries.map(c => <option key={c}>{c}</option>)}
                  </select>
                </label>
              </div>

              <div className="mode-label">CHOOSE YOUR CHAT</div>

              <div className="mode-switch">
                <button
                  className={mode === "video" ? "mode-option selected" : "mode-option"}
                  onClick={() => setMode("video")}
                >
                  <Video size={19} />
                  <span>
                    <b>Video chat</b>
                    <small>Face-to-face conversations</small>
                  </span>
                </button>

                <button
                  className={mode === "text" ? "mode-option selected" : "mode-option"}
                  onClick={() => setMode("text")}
                >
                  <MessageCircle size={19} />
                  <span>
                    <b>Text chat</b>
                    <small>Start with a message</small>
                  </span>
                </button>
              </div>

              <div className="status-panel">
                <span className={status.startsWith("Finding") ? "status-dot searching" : "status-dot"}></span>
                <div>
                  <b>{status}</b>
                  <small>
                    {match
                      ? "You're connected. Be kind and respectful."
                      : "Your preferences are ready."}
                  </small>
                </div>
                <span className="status-location">🌏 {country}</span>
              </div>

              <div className="match-actions">
                <button
                  className="button button-dark start-button"
                  onClick={startMatching}
                >
                  <Search size={18} />
                  {match ? "Find someone else" : "Start matching"}
                </button>

                {(match || status.startsWith("Finding")) && (
                  <button
                    className="button button-outline"
                    onClick={stopMatching}
                  >
                    Stop
                  </button>
                )}
              </div>

              <div className="safety-note">
                <ShieldCheck size={16} />
                <span>
                  18+ only. You can leave, block, or report a conversation
                  at any time.
                </span>
              </div>
            </section>

            <section className="conversation-card">
              <div className="conversation-top">
                <div>
                  <span className="eyebrow">YOUR CONVERSATION</span>
                  <h3>{match ? "You're connected" : "Ready when you are"}</h3>
                </div>
                <span className={match ? "connection-badge connected" : "connection-badge"}>
                  {match ? "LIVE" : "WAITING"}
                </span>
              </div>

              {mode === "video" ? (
                <div className="video-stage">
                  <div className="remote-video">
                    <video ref={remoteVideo} autoPlay playsInline />
                    <div className="video-placeholder">
                      <div className="video-avatar"><Users size={30} /></div>
                      <b>
                        {match ? "Connecting video…" : "Your match will appear here"}
                      </b>
                      <small>
                        {match ? "Say hello!" : "Start matching to meet someone"}
                      </small>
                    </div>
                  </div>

                  <div className="local-video">
                    <video ref={localVideo} autoPlay muted playsInline />
                    <span>You</span>
                  </div>

                  <div className="video-controls">
                    <button
                      title="Toggle microphone"
                      onClick={() => {
                        setMuted(!muted);
                        localStream.current?.getAudioTracks().forEach(
                          t => t.enabled = muted
                        );
                      }}
                    >
                      {muted ? <MicOff size={17} /> : <Mic size={17} />}
                    </button>

                    <button
                      title="Toggle camera"
                      onClick={() => {
                        setCameraOff(!cameraOff);
                        localStream.current?.getVideoTracks().forEach(
                          t => t.enabled = cameraOff
                        );
                      }}
                    >
                      {cameraOff ? <VideoOff size={17} /> : <Video size={17} />}
                    </button>

                    {match && (
                      <button title="Next person" onClick={nextMatch}>
                        <SkipForward size={17} />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-chat">
                  <div className="chat-empty">
                    <div className="chat-icon"><MessageCircle size={27} /></div>
                    <b>{match ? "Say hello!" : "Your chat starts here"}</b>
                    <span>
                      {match
                        ? "A new connection is ready."
                        : "Start matching to open a conversation."}
                    </span>
                  </div>

                  <div className="message-list">
                    {messages.map((m, i) => (
                      <div
                        className={m.self ? "message own" : "message"}
                        key={i}
                      >
                        {m.text}
                      </div>
                    ))}
                    <div ref={chatEnd} />
                  </div>

                  <form className="chat-compose" onSubmit={sendMessage}>
                    <input
                      value={draft}
                      onChange={e => setDraft(e.target.value)}
                      placeholder={match ? "Write a message…" : "Waiting for a match"}
                      disabled={!match}
                    />
                    <button disabled={!match || !draft.trim()}>
                      <Send size={17} />
                    </button>
                  </form>
                </div>
              )}

              <div className="conversation-footer">
                <span><ShieldCheck size={15} /> Private by design</span>
                {match && (
                  <button className="text-link danger" onClick={reportUser}>
                    <Flag size={14} /> Report
                  </button>
                )}
              </div>
            </section>
          </div>
        ) : tab === "friends" ? (
          <section className="content-card">
            <div className="section-heading">
              <div>
                <span className="eyebrow">YOUR PEOPLE</span>
                <h2>Friends & requests</h2>
              </div>
            </div>

            <div className="friend-search">
              <Search size={18} />
              <input
                value={friendId}
                onChange={e => setFriendId(e.target.value)}
                placeholder="Search by WORLDCHAT username"
              />
              <button className="button button-dark" onClick={addFriend}>
                <UserPlus size={16} /> Send request
              </button>
            </div>

            <h3 className="subsection-title">
              Friend requests <span className="count">{requests.length}</span>
            </h3>

            {requests.length === 0 ? (
              <p className="muted">No pending requests right now.</p>
            ) : (
              requests.map(r => (
                <div className="friend-row" key={r.id}>
                  <span className="avatar">
                    {(r.requester_profile?.display_name || "U")[0]}
                  </span>
                  <div className="friend-meta">
                    <b>{r.requester_profile?.display_name || "WORLDCHAT user"}</b>
                    <small>@{r.requester_profile?.username}</small>
                  </div>
                  <button
                    className="button button-dark button-small"
                    onClick={() => acceptRequest(r.id)}
                  >
                    <Check size={15} /> Accept
                  </button>
                </div>
              ))
            )}

            <h3 className="subsection-title">
              Your friends <span className="count">{friends.length}</span>
            </h3>

            {friends.length === 0 ? (
              <p className="muted">
                Your friend list will appear here after requests are accepted.
              </p>
            ) : (
              friends.map(f => {
                const p = f.requester === session.user.id
                  ? f.addressee_profile
                  : f.requester_profile;

                const otherUserId = f.requester === session.user.id
                  ? f.addressee
                  : f.requester;

                return (
                  <div className="friend-row" key={f.id}>
                    <span className="avatar">
                      {(p?.display_name || "U")[0]}
                    </span>

                    <div className="friend-meta">
                      <b>{p?.display_name}</b>
                      <small>@{p?.username}</small>
                    </div>

                    <div className="friend-actions">
                      <button
                        className="button button-outline button-small"
                        onClick={() => openPrivateChat(f)}
                      >
                        <MessageCircle size={15} /> Message
                      </button>

                      <button
                        className="button button-outline button-small"
                        title="Voice call"
                        onClick={() => startFriendCall({
                          id: otherUserId,
                          display_name: p?.display_name,
                          username: p?.username
                        }, "audio")}
                      >
                        <Phone size={15} /> Voice
                      </button>

                      <button
                        className="button button-dark button-small"
                        title="Video call"
                        onClick={() => startFriendCall({
                          id: otherUserId,
                          display_name: p?.display_name,
                          username: p?.username
                        }, "video")}
                      >
                        <Video size={15} /> Video
                      </button>
                    </div>
                  </div>
                );
              })
            )}

            {selectedFriend && (
              <div className="content-card">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">PRIVATE CHAT</span>
                    <h2>{selectedFriend.display_name}</h2>
                    <small>@{selectedFriend.username}</small>
                  </div>

                  <button
                    className="button button-outline"
                    onClick={() => setSelectedFriend(null)}
                  >
                    Close
                  </button>
                </div>

                <div className="message-list">
                  {privateMessages.map(m => (
                    <div
                      key={m.id}
                      className={
                        m.sender_id === session.user.id
                          ? "message own"
                          : "message"
                      }
                    >
                      {m.message}
                    </div>
                  ))}
                </div>

                <form
                  className="chat-compose"
                  onSubmit={sendPrivateMessage}
                >
                  <input
                    value={privateDraft}
                    onChange={e => setPrivateDraft(e.target.value)}
                    placeholder="Write a private message..."
                  />
                  <button disabled={!privateDraft.trim()}>
                    <Send size={17} />
                  </button>
                </form>
              </div>
            )}
          </section>
        ) : (
          <section className="content-card profile-card">
            <div className="section-heading">
              <div>
                <span className="eyebrow">YOUR ACCOUNT</span>
                <h2>Your profile</h2>
              </div>
            </div>

            <form onSubmit={saveProfile} className="profile-form">
              <label>
                Display name
                <input
                  value={profile.display_name || ""}
                  onChange={e => setProfile({
                    ...profile,
                    display_name: e.target.value
                  })}
                  placeholder="How should people see you?"
                />
              </label>

              <label>
                Unique username
                <input
                  value={profile.username || ""}
                  onChange={e => setProfile({
                    ...profile,
                    username: e.target.value.replace(/[^a-z0-9_]/gi, "")
                  })}
                  placeholder="your_username"
                />
              </label>

              <label>
                Gender (for matching)
                <select
                  value={profile.gender || "Woman"}
                  onChange={e => setProfile({
                    ...profile,
                    gender: e.target.value
                  })}
                >
                  <option>Woman</option>
                  <option>Man</option>
                  <option>Non-binary</option>
                  <option>Prefer not to say</option>
                </select>
              </label>

              <label>
                Country
                <select
                  value={profile.country || "Japan"}
                  onChange={e => setProfile({
                    ...profile,
                    country: e.target.value
                  })}
                >
                  {countries.filter(c => c !== "Worldwide").map(c => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>

              <button className="button button-dark" type="submit">
                Save profile
              </button>
            </form>

            <div className="profile-id">
              <div>
                <small>YOUR WORLDCHAT ID</small>
                <b>@{profile.username || "choose_a_username"}</b>
              </div>

              <button
                className="icon-button"
                onClick={() => {
                  navigator.clipboard?.writeText(
                    "@" + (profile.username || "")
                  );
                  setNotice("Username copied.");
                }}
              >
                <Copy size={17} />
              </button>
            </div>
          </section>
        )}

        {incomingCall && (
          <div
            className="call-overlay"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              background: "rgba(8, 12, 24, 0.78)",
              display: "grid",
              placeItems: "center",
              padding: 20
            }}
          >
            <div
              className="call-dialog"
              style={{
                width: "min(440px, 100%)",
                background: "white",
                color: "#172033",
                borderRadius: 18,
                padding: 24,
                boxShadow: "0 20px 70px rgba(0,0,0,.3)"
              }}
            >
              <span className="eyebrow">
                INCOMING {incomingCall.callType === "audio" ? "VOICE" : "VIDEO"} CALL
              </span>
              <h2>WORLDCHAT friend is calling</h2>
              <p>Would you like to answer?</p>

              <div
                className="call-dialog-actions"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  marginTop: 20
                }}
              >
                <button className="button button-dark" onClick={acceptFriendCall}>
                  <Phone size={16} /> Accept
                </button>

                <button className="button button-outline" onClick={declineFriendCall}>
                  <X size={16} /> Decline
                </button>
              </div>
            </div>
          </div>
        )}

        {friendCall && (
          <div
            className="call-overlay"
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              background: "rgba(8, 12, 24, 0.86)",
              display: "grid",
              placeItems: "center",
              padding: 20
            }}
          >
            <div
              className="call-dialog active-call-dialog"
              style={{
                width: "min(760px, 100%)",
                maxHeight: "90vh",
                overflowY: "auto",
                background: "white",
                color: "#172033",
                borderRadius: 18,
                padding: 24,
                boxShadow: "0 20px 70px rgba(0,0,0,.3)"
              }}
            >
              <div className="section-heading">
                <div>
                  <span className="eyebrow">
                    PRIVATE {friendCall.callType === "audio" ? "VOICE" : "VIDEO"} CALL
                  </span>
                  <h2>{friendCall.displayName}</h2>
                  <small>{friendCall.status}</small>
                </div>
                <span className="connection-badge connected">
                  {friendCall.status === "Connected" ? "LIVE" : "CALLING"}
                </span>
              </div>

              {friendCall.callType === "video" ? (
                <div
                  className="friend-call-videos"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "2fr 1fr",
                    gap: 10
                  }}
                >
                  <video
                    ref={friendRemoteVideo}
                    autoPlay
                    playsInline
                    style={{
                      width: "100%",
                      minHeight: 220,
                      background: "#111827",
                      borderRadius: 12,
                      objectFit: "cover"
                    }}
                  />

                  <video
                    ref={friendLocalVideo}
                    autoPlay
                    muted
                    playsInline
                    className="friend-local-call-video"
                    style={{
                      width: "100%",
                      minHeight: 140,
                      background: "#111827",
                      borderRadius: 12,
                      objectFit: "cover"
                    }}
                  />
                </div>
              ) : (
                <div
                  className="friend-audio-call"
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 12,
                    padding: 36,
                    background: "#f2f5fa",
                    borderRadius: 14
                  }}
                >
                  <Phone size={34} />
                  <b>Voice call</b>
                  <span>Keep talking and enjoy your conversation.</span>
                  <audio ref={friendRemoteAudio} autoPlay />
                  <video
                    ref={friendLocalVideo}
                    autoPlay
                    muted
                    playsInline
                    style={{
                      width: 1,
                      height: 1,
                      opacity: 0,
                      position: "absolute"
                    }}
                  />
                </div>
              )}

              <div
                className="call-dialog-actions"
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 10,
                  marginTop: 20
                }}
              >
                <button
                  className="button button-outline"
                  onClick={() => {
                    const next = !friendCallMuted;
                    setFriendCallMuted(next);
                    friendLocalStream.current?.getAudioTracks().forEach(
                      track => {
                        track.enabled = !next;
                      }
                    );
                  }}
                >
                  {friendCallMuted ? <MicOff size={16} /> : <Mic size={16} />}
                  {friendCallMuted ? "Unmute" : "Mute"}
                </button>

                {friendCall.callType === "video" && (
                  <button
                    className="button button-outline"
                    onClick={() => {
                      const next = !friendCameraOff;
                      setFriendCameraOff(next);
                      friendLocalStream.current?.getVideoTracks().forEach(
                        track => {
                          track.enabled = !next;
                        }
                      );
                    }}
                  >
                    {friendCameraOff
                      ? <VideoOff size={16} />
                      : <Video size={16} />}
                    {friendCameraOff ? "Camera on" : "Camera off"}
                  </button>
                )}

                <button className="button button-dark" onClick={endFriendCall}>
                  <Phone size={16} /> End call
                </button>
              </div>
            </div>
          </div>
        )}

        <footer className="footer">
          <span>© 2026 WORLDCHAT</span>
          <span><ShieldCheck size={14} /> Connect respectfully · 18+ only</span>
          <span>Built for real conversations</span>
        </footer>
      </main>
    </div>
  );
}
